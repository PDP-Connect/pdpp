// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Resource Server family cases. Each case cites the inventory records it observes; the stand-in's fault for that id changes the behavior the case observes.

import { citeProductResponses } from "../harness/case-exchanges.ts";
import { CaseStop, stop } from "../harness/case-stop.ts";
import type { ResourceGrant, ResourceStreamSelection, ResourcesFamily } from "../harness/families/resources.ts";
import { describeResourceExchange } from "../harness/families/resources.ts";
import type { PdppResponse, RequestOptions } from "../harness/http.ts";
import { isNonDecision, request, requestCore, resolveResponseLink } from "../harness/http.ts";
import { ProductAnswer } from "../harness/product-answer.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { decodeWireDecision, recordDecodedFailure } from "../harness/verdict-policy.ts";
import type { AssertionEvidence, AssertionOutcome, Evidence } from "../report/result.ts";
import { recordedExample, sampledPass } from "../report/tested-example.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { reason, VERDICT_SEVERITY } from "../report/verdict.ts";
import { requirementRecords } from "../requirements/records/index.ts";

export const object = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
export const rows = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

const decodedReplies = new WeakMap<object, object>();

interface ReplyEvidence {
  readonly observation: string;
  readonly response?: Evidence;
}

/** Binds protocol decisions to safe metadata of the responses actually used for the assertion. */
export class Observation {
  private readonly captured = new WeakMap<object, ReplyEvidence>();
  private readonly deciding = new Map<object, ReplyEvidence>();
  private readonly passedResponses = new Set<Evidence | undefined>();
  private readonly failedResponses = new Set<Evidence | undefined>();
  private readonly problems: string[] = [];
  /** The exchanges of the responses a failed expectation judged, kept for the private evidence pack. */
  private readonly failedExchanges: Evidence[] = [];
  private readonly observed: string[] = [];
  /** Legs the observation could not settle: a response that decided nothing, or a control or fixture the run lacks. */
  private readonly unresolvedLegs: string[] = [];
  private readonly unmetNeeds: Reason<NeedCode>[] = [];
  private readonly adapterErrors: Reason<"adapter-error">[] = [];

  private readonly source: string;
  private readonly requireCapture: boolean;

  constructor(source: string, requireCapture = false) {
    this.source = source;
    this.requireCapture = requireCapture;
  }

  async get(
    family: ResourcesFamily,
    path: string,
    options: RequestOptions & {
      readonly observeVersion?: true;
      readonly query?: Record<string, string | undefined>;
    } = {}
  ): Promise<PdppResponse> {
    const { observeVersion, ...requestOptions } = options;
    const send = family.requireCoreVersion && !observeVersion ? requestCore : request;
    const response = await send(family.queryBase, `${family.queryBase}${path}`, {
      ...requestOptions,
      advertisedEvidenceQueryBase: family.queryBase,
    });
    if (!isNonDecision(response.status)) {
      this.captured.set(response, { observation: describeResourceExchange(response), response: response.evidence });
    }
    return response;
  }

  /** An exchange against any URL, for metadata and challenges. */
  async raw(family: Pick<ResourcesFamily, "queryBase">, url: string, options: RequestOptions = {}): Promise<PdppResponse> {
    const response = await request(family.queryBase, url, options);
    if (!isNonDecision(response.status) || response.status === 302) {
      this.captured.set(response, { observation: describeResourceExchange(response), response: response.evidence });
    }
    return response;
  }

  /** Use the evidence another observation captured for a response it fetched, when this one judges that response too. */
  adopt(from: Observation, response: PdppResponse): void {
    const captured = from.captured.get(response);
    if (captured !== undefined) {
      this.captured.set(response, captured);
    }
  }

  /** Cite a shape-only capture the target handed back (not a response this observation fetched) as deciding evidence. */
  cite(capture: string): void {
    this.deciding.set({}, { observation: capture });
  }

  expect(matches: boolean, success: string, failure: string, replies: readonly object[] = []): void {
    const judged = matches ? this.passedResponses : this.failedResponses;
    if (replies.length === 0) {
      judged.add(undefined);
    }
    for (const response of replies) {
      const captured = this.captured.get(response);
      judged.add(captured?.response);
      if (captured !== undefined) {
        this.deciding.set(response, captured);
      }
    }
    if (matches) {
      this.observed.push(success);
    } else {
      this.problems.push(failure);
      for (const response of replies) {
        const exchange = (response as Partial<Pick<PdppResponse, "evidence">>).evidence;
        if (exchange && !this.failedExchanges.includes(exchange)) {
          this.failedExchanges.push(exchange);
        }
      }
    }
  }

  /** A control is judged only after its operation-specific decoder returns an actual decision. */
  expectDecision(
    value:
      | { readonly decision: "decoded"; readonly matches: boolean; readonly reply?: PdppResponse }
      | { readonly decision: "missing" | "non-decision"; readonly undecided: string },
    success: string,
    failure: string
  ): void {
    if (value.decision !== "decoded") {
      this.unresolved(value.undecided);
      return;
    }
    const reply = value.reply ?? decodedReplies.get(value);
    if (!value.matches) {
      recordDecodedFailure(this.source, failure, reply === undefined ? undefined : this.captured.get(reply)?.observation);
    }
    this.expect(value.matches, success, failure, reply === undefined ? [] : [reply]);
  }

  /** Judge a response's status; use expectDecision for controls requiring decoded evidence. */
  expectResponse(response: PdppResponse, matches: boolean, success: string, failure: string, undecided: string): void {
    if (isNonDecision(response.status)) {
      this.unresolved(undecided);
      return;
    }
    this.expect(matches, success, failure, [response]);
  }

  /** Record a needed leg whose response did not decide the protocol question. The case is Inconclusive: run it again. */
  unresolved(undecided: string): void {
    this.unresolvedLegs.push(undecided);
  }

  /** Record a leg that needs a control, an input or a fixture the run lacks. The case is Not run for it. */
  lacks(need: Reason<NeedCode>): void {
    this.unmetNeeds.push(need);
  }

  /**
   * Record a leg whose adapter member threw. The adapter's error decides this observation only: a failure another
   * observation already saw still decides the records it covers.
   */
  adapterFailed(error: Reason<"adapter-error">): void {
    this.adapterErrors.push(error);
  }

  /** True once any expectation has failed. */
  get failed(): boolean {
    return this.problems.length > 0;
  }

  /** Whether a leg already went unanswered, so the outcome is at best inconclusive. */
  get undecided(): boolean {
    return this.unresolvedLegs.length > 0;
  }

  /**
   * The case cannot go on for want of a control, an input or a fixture. A failure already observed still decides it;
   * with none, the case is Not run for that need. A missing input never hides what was seen.
   */
  unobservable(need: Reason<NeedCode>): AssertionOutcome {
    if (this.failed) {
      return this.outcome();
    }
    throw new CaseStop({ outcome: "not-run", reason: need });
  }

  sampledOutcome(caseId: string, assertion: string): AssertionOutcome {
    const outcome = this.outcome();
    if (outcome.outcome !== "pass") {
      return outcome;
    }
    const evidence = [...this.deciding.keys()].flatMap((reply) =>
      "evidence" in reply ? [(reply as PdppResponse).evidence] : []
    );
    const example = recordedExample({ caseId, assertion, evidence });
    return example ? { ...outcome, ...sampledPass([example]) } : outcome;
  }

  outcome(): AssertionOutcome {
    let observation = this.observed.join(" ") || "Observed.";
    if (this.unresolvedLegs.length > 0 || this.unmetNeeds.length > 0) {
      observation = `Unresolved: ${[...this.unmetNeeds.map(({ text }) => text), ...this.unresolvedLegs].join("; ")}`;
    }
    if (this.problems.length > 0) {
      observation = this.problems.join(" ");
    }
    const evidence: [AssertionEvidence, ...AssertionEvidence[]] = [
      citeProductResponses(
        { source: this.source, observation },
        [...(this.failed ? this.failedResponses : this.passedResponses)]
      ),
      ...[...this.deciding.values()].map(({ observation, response }) =>
        citeProductResponses({ source: this.source, observation }, [response])
      ),
    ];
    if (this.problems.length > 0) {
      return {
        outcome: "fail",
        detail: this.problems.join(" "),
        evidence,
        ...(this.failedExchanges.length > 0 && { exchanges: [...this.failedExchanges] }),
      };
    }
    const [adapterError] = this.adapterErrors;
    if (adapterError) {
      return { outcome: "error", reason: adapterError };
    }
    const [need] = this.unmetNeeds;
    if (need) {
      // A needed control, input or fixture outranks a rerun: a rerun alone cannot decide the case.
      return { outcome: "not-run", reason: need };
    }
    if (this.unresolvedLegs.length > 0) {
      return {
        outcome: "inconclusive",
        reason: reason.rerun(
          `The response decided nothing about ${this.unresolvedLegs.join("; ")}. Run the case again once the server answers it.`
        ),
        evidence,
      };
    }
    if (this.observed.length === 0) {
      return {
        outcome: "error",
        reason: reason.suiteError(`The case recorded no protocol decision for ${this.source}.`),
      };
    }
    if (this.requireCapture && this.deciding.size === 0) {
      return {
        outcome: "inconclusive",
        reason: reason.rerun(`No deciding response was captured for ${this.source}. Run the case again.`),
        evidence,
      };
    }
    return { outcome: "pass", evidence };
  }
}

/** Drain every request before a failed arm lets the caller close its disposable fixture. */
export async function settleResourceRequests<const Runs extends readonly unknown[]>(
  pending: Runs
): Promise<{ -readonly [Index in keyof Runs]: Awaited<Runs[Index]> }> {
  const settled = await Promise.allSettled(pending);
  return settled.map((result) => {
    if (result.status === "rejected") {
      throw result.reason;
    }
    return result.value;
  }) as { -readonly [Index in keyof Runs]: Awaited<Runs[Index]> };
}

/**
 * One outcome for a record that several observations decide: a failure in any of them wins, then the worst stop
 * in any of them, else the first pass. An empty set decides nothing, so it is never a pass.
 */
export function worst(...outcomes: readonly AssertionOutcome[]): AssertionOutcome {
  const [first] = outcomes;
  if (first === undefined) {
    return { outcome: "error", reason: reason.suiteError("A record was decided from no observation.") };
  }
  return outcomes.find(({ outcome }) => outcome === "fail") ?? worstTypedStop(outcomes) ?? first;
}

export function decodedStreamListReply(reply: Pick<PdppResponse, "status" | "json">): boolean {
  const { object: kind, data } = object(reply.json);
  return reply.status === 200 && kind === "list" && Array.isArray(data);
}

export function decodedListReply(reply: Pick<PdppResponse, "status" | "json">): boolean {
  const { object: kind, data, has_more: hasMore } = object(reply.json);
  return reply.status === 200 && kind === "list" && Array.isArray(data) && typeof hasMore === "boolean";
}

export function decodedRecordReply(reply: Pick<PdppResponse, "status" | "json">, id: string): boolean {
  const { object: kind, id: actual, data } = object(reply.json);
  return (
    reply.status === 200 &&
    kind === "record" &&
    actual === id &&
    typeof data === "object" &&
    data !== null &&
    !Array.isArray(data)
  );
}

// The status/code pairing is authoritative for code-only duties. A duty about a
// full error-table entry also checks that entry's type.
const CORE_RESOURCE_REFUSALS = new Map<string, number>([
  ["invalid_cursor", 400],
  ["invalid_request", 400],
  ["invalid_expand", 400],
  ["unknown_field", 400],
  ["unsupported_version", 400],
  ["authentication_error", 401],
  ["authorization_state.unsupported_legacy_shape", 401],
  ["field_not_granted", 403],
  ["insufficient_scope", 403],
  ["grant_stream_not_allowed", 403],
  ["grant_time_range_exceeded", 403],
  ["grant_expired", 401],
  ["grant_revoked", 401],
  ["grant_invalid", 403],
  ["disclosure_unavailable", 403],
  ["blob_not_found", 404],
  ["not_found", 404],
  ["cursor_expired", 410],
  ["rate_limit_exceeded", 429],
  ["api_error", 500],
]);

const CORE_RESOURCE_ERROR_TYPES = new Map<number, string>([
  [400, "invalid_request_error"],
  [401, "authentication_error"],
  [403, "permission_error"],
  [404, "not_found_error"],
  [410, "gone_error"],
  [429, "rate_limit_error"],
  [500, "api_error"],
]);

function coreResourceErrorCode(
  response: Pick<PdppResponse, "status" | "json">,
  requireTableType = false
): string | undefined {
  const { code, type } = object(object(response.json).error);
  if (typeof code !== "string" || CORE_RESOURCE_REFUSALS.get(code) !== response.status) {
    return undefined;
  }
  // Core 2417 expressly defines the unsupported-version type. Do not turn
  // omission of that type into a protocol decision for version validation.
  return (requireTableType || code === "unsupported_version") && CORE_RESOURCE_ERROR_TYPES.get(response.status) !== type
    ? undefined
    : code;
}

/** Judge the status/code duty, not a type introduced by a different Core sentence. */
export function matchesResourceError(response: PdppResponse, expected = coreResourceErrorCode(response)): boolean {
  return expected !== undefined && coreResourceErrorCode(response) === expected;
}

/** A Core error-table assertion, where the cited table row specifies the type as well. */
export function matchesResourceErrorTable(response: PdppResponse, expected: string): boolean {
  return coreResourceErrorCode(response, true) === expected;
}

/** Admit only a decoded protocol refusal or an operation-specific decoded success. */
export function resourceDecision(
  reply: Pick<PdppResponse, "status" | "json">,
  matches: () => boolean,
  undecided: string,
  decodedSuccess = false
) {
  const decoded = decodeWireDecision(
    { status: reply.status, body: reply.json },
    {
      accepted: () => (decodedSuccess ? true : undefined),
      refused: ({ body, status }) => coreResourceErrorCode({ status, json: body }),
    },
    undecided
  );
  if (decoded.decision === "accepted" || decoded.decision === "refused") {
    const outcome = { decision: "decoded", matches: matches() } as const;
    decodedReplies.set(outcome, reply);
    return outcome;
  }
  return { decision: decoded.decision === "non-decision" ? "non-decision" : "missing", undecided } as const;
}
export const dataOf = (response: PdppResponse): readonly Record<string, unknown>[] =>
  rows(object(response.json).data).map(object);
export const idsOf = (response: PdppResponse): readonly string[] =>
  dataOf(response).map((row) => `${row.instance_id}/${row.id}`);

/** A 302 is a blob delivery response under Core. This checks the handoff, without dereferencing Location. */
export function observeBlobDelivery(seen: Observation, reply: PdppResponse, known: Uint8Array | undefined): void {
  if (reply.status === 302) {
    const location = reply.headers.get("location")?.trim();
    const resolved = location ? URL.parse(resolveResponseLink(reply, location) ?? "") : null;
    const directives = reply.headers
      .get("cache-control")
      ?.toLowerCase()
      .split(",")
      .map((part) => part.trim());
    seen.expectDecision(
      {
        decision: "decoded",
        reply,
        matches:
          resolved !== null &&
          ["http:", "https:"].includes(resolved.protocol) &&
          directives?.includes("no-store") === true,
      },
      "The blob response handed off delivery with Location and Cache-Control: no-store. Signing and expiry require separate evidence.",
      "The blob's 302 lacked an HTTP Location or Cache-Control: no-store."
    );
    return;
  }
  if (reply.status === 200 && known === undefined) {
    seen.lacks(reason.fixture("blob-bytes", "The fixture blob bytes to compare with the direct response"));
    return;
  }
  seen.expectResponse(
    reply,
    reply.status === 200 && known !== undefined && Buffer.from(reply.body).equals(Buffer.from(known)),
    "The direct response returned the stored blob bytes.",
    `The blob fetch returned HTTP ${reply.status} and did not deliver the expected blob.`,
    "A resource response delivering the blob"
  );
}

/** On a blob fetch, Core assigns success semantics to 302 even before the Location is followed. */
export function expectBlobRefusal(
  seen: Observation,
  reply: PdppResponse,
  matches: boolean,
  success: string,
  failure: string
): void {
  if (reply.status === 302) {
    seen.expectDecision({ decision: "decoded", reply, matches: false }, success, failure);
    return;
  }
  seen.expectResponse(reply, matches, success, failure, "A resource response to the blob fetch");
}

/**
 * The `instance_id` query for a single-record read or delete (Core 2336, 2345). Core requires it when the query
 * context covers more than one instance of the stream and makes it OPTIONAL otherwise. When the store holds one
 * instance, no query context can cover more, so a case that is not about `instance_id` leaves it out and a target
 * that does not take the optional parameter is judged on the case's own subject. A store that holds several
 * instances gets it, as before. The cases for the parameter itself always send it.
 */
export function instanceQuery(
  family: ResourcesFamily,
  instance: string
): { readonly instance_id: string } | Record<string, never> {
  const { cast, storedInstances = [cast.instances.first, cast.instances.second] } = family.fixture;
  return storedInstances.length > 1 ? { instance_id: instance } : {};
}

/**
 * The absolute URL of a `blob_ref.fetch_url`. Core types it as a string (2918), so a relative reference is
 * resolved against the URL of the response that carried it (RFC 3986 Section 5).
 */
export function fetchUrlOf(response: PdppResponse): string | undefined {
  const value = object(object(object(response.json).data).blob_ref).fetch_url;
  return typeof value === "string" ? resolveResponseLink(response, value) : undefined;
}

export function resolveFetchUrl(reference: string, responseUrl: string): string | undefined {
  return URL.parse(reference, responseUrl)?.href;
}

export const errorOf = (response: PdppResponse) => object(object(response.json).error);

/**
 * What an exchange the server expired with 410 `cursor_expired` leaves unobserved. Core 321 and 2599 let a server expire
 * change history and fail the session with 410 cursor_expired, with no minimum retention period. That answer is
 * allowed, so the duty the exchange would have judged is unobserved, not failed. The caller tests `isCursorExpired`.
 */
export const expiredGap = (what: string) =>
  `${what}; the server expired it with 410 cursor_expired, which Core allows (lines 321, 2599), so it was not observed`;

/**
 * The instance handle a grant's client is served for a cast instance: the grant's handle (Core 439, 2183),
 * which is the cast's own handle unless the target serves clients pairwise handles (Core 1429).
 */
export function servedHandle(grant: Pick<ResourceGrant, "handles">, instance: string): string {
  return grant.handles?.[instance] ?? instance;
}

/** Client queries name the issued grant's handle; fixture writes and grant selection name the cast instance. */
export function clientInstanceQuery(
  family: ResourcesFamily,
  grant: Pick<ResourceGrant, "handles">,
  instance: string
): ReturnType<typeof instanceQuery> {
  return instanceQuery(family, servedHandle(grant, instance));
}

/**
 * The grant a case needs. The adapter's own stop or product answer passes through unchanged, because only the suite
 * knows what a refusal means. Any other throw from the adapter's grant control is the adapter's fault.
 */
export async function grantOf(family: ResourcesFamily, streams: readonly ResourceStreamSelection[]) {
  try {
    return await family.grant(streams);
  } catch (error) {
    if (error instanceof CaseStop || error instanceof ProductAnswer) {
      throw error;
    }
    throw stop.adapterError(
      "The resources.grant control threw while issuing an approved client grant for the case's synthetic selection.",
      error
    );
  }
}

/** The server's named refusal of a grant that lists several instances for one stream (Core 1184 and 1398 do not oblige it). */
export const isFanInRefusal = (error: unknown): error is ProductAnswer =>
  error instanceof ProductAnswer && error.errorCode === "unsupported_instance_fan_in";

export interface GrantFor {
  readonly grant: ResourceGrant;
  /** The selections this grant was issued for. */
  readonly selections: readonly ResourceStreamSelection[];
}

/**
 * The grants a case reads under. It asks for the grant the case needs; when the server refuses a stream that lists
 * several instances with `unsupported_instance_fan_in`, it asks for one grant per instance instead, each listing that
 * one handle. The case judges each, and reports the part that only a response spanning instances shows as not
 * arranged (`fanInRefused`). Any other answer passes through unchanged.
 */
export async function grantsOf(
  family: ResourcesFamily,
  selections: readonly ResourceStreamSelection[]
): Promise<{ readonly fanInRefused: boolean; readonly issued: readonly GrantFor[] }> {
  try {
    return { fanInRefused: false, issued: [{ grant: await grantOf(family, selections), selections }] };
  } catch (error) {
    if (!(isFanInRefusal(error) && selections.some(({ instanceIds }) => instanceIds.length > 1))) {
      throw error;
    }
  }
  const instances = [...new Set(selections.flatMap(({ instanceIds }) => instanceIds))];
  const issued: GrantFor[] = [];
  for (const instance of instances) {
    const own = selections
      .filter(({ instanceIds }) => instanceIds.includes(instance))
      .map((selection) => ({ ...selection, instanceIds: [instance] }));
    // biome-ignore lint/performance/noAwaitInLoops: one grant at a time
    issued.push({ grant: await grantOf(family, own), selections: own });
  }
  return { fanInRefused: true, issued };
}

/** A case over the inventory records it observes. The first id keys the case and its fault. */
export function defineCase(
  slug: string,
  ids: readonly [string, ...string[]],
  run: FamilyCase<"resources">["run"]
): FamilyCase<"resources"> {
  return { caseId: `${ids[0]}/${slug}`, family: "resources", requirements: requirementRecords(ids), run };
}

/**
 * One outcome for the observations that together decide one record. A failure in any of them fails the record;
 * a stop in any of them, with no failure, leaves the record at the worst stop. No parts decide nothing.
 */
export function joinOutcomes(parts: readonly AssertionOutcome[]): AssertionOutcome {
  const failed = parts.filter(
    (part): part is Extract<AssertionOutcome, { outcome: "fail" }> => part.outcome === "fail"
  );
  if (failed.length > 0) {
    const exchanges = failed.flatMap((part) => part.exchanges ?? []);
    return {
      outcome: "fail",
      detail: failed.map(({ detail }) => detail).join(" "),
      evidence: nonEmptyEvidence(failed.flatMap(({ evidence }) => evidence)),
      ...(exchanges.length > 0 && { exchanges }),
    };
  }
  // A stop decides nothing and must never join into a Pass; the worst one keeps its reason.
  const stopped = worstTypedStop(parts);
  if (stopped) {
    return stopped;
  }
  if (parts.length === 0) {
    return { outcome: "error", reason: reason.suiteError("A record was decided from no observation.") };
  }
  // Every part showed the Core condition absent: the record stays Not applicable on all their exchanges.
  const [first] = parts;
  if (first?.outcome === "not-applicable" && parts.every((part) => part.outcome === "not-applicable")) {
    const exchanges = parts.flatMap((part) => (part.outcome === "not-applicable" ? (part.exchanges ?? []) : []));
    return { ...first, ...(exchanges.length > 0 && { exchanges }) };
  }
  return {
    outcome: "pass",
    evidence: nonEmptyEvidence(parts.flatMap((part) => (part.outcome === "pass" ? part.evidence : []))),
    ...sampledPass(parts.flatMap((part) => (part.outcome === "pass" ? (part.testedOn ?? []) : []))),
  };
}

type TypedStop = Extract<AssertionOutcome, { outcome: "not-run" | "inconclusive" | "error" }>;

function worstTypedStop(parts: readonly AssertionOutcome[]): TypedStop | undefined {
  let severest: TypedStop | undefined;
  for (const part of parts) {
    if ("reason" in part && (!severest || VERDICT_SEVERITY[part.outcome] > VERDICT_SEVERITY[severest.outcome])) {
      severest = part;
    }
  }
  return severest;
}

function nonEmptyEvidence(list: readonly AssertionEvidence[]): [AssertionEvidence, ...AssertionEvidence[]] {
  const [first, ...rest] = list;
  if (first === undefined) {
    throw new Error("A decided outcome carries evidence.");
  }
  return [first, ...rest];
}

/**
 * Runs one leg of a record's observations. A stop the leg throws is recorded in that observation only, so the other
 * records it does not decide are not held back by it. A rerun stays a rerun; a needed control, input or fixture stays
 * Not run for it.
 */
export async function observeLeg(seen: Observation, step: () => Promise<void>): Promise<AssertionOutcome> {
  try {
    await step();
  } catch (error) {
    const stopped = error instanceof CaseStop ? error.outcome : undefined;
    if (stopped?.outcome === "error" && stopped.reason.code === "adapter-error" && !("violation" in stopped)) {
      seen.adapterFailed(stopped.reason as Reason<"adapter-error">);
      return seen.outcome();
    }
    if (!stopped || stopped.outcome === "error") {
      throw error;
    }
    if (stopped.outcome === "inconclusive") {
      seen.unresolved(stopped.reason.text);
    } else if ("violation" in stopped) {
      throw error;
    } else {
      seen.lacks(stopped.reason);
    }
  }
  return seen.outcome();
}
