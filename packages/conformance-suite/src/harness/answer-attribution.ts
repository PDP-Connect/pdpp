// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { BlockingViolation, Evidence, EvidenceOfCondition } from "../report/result.ts";
import { parseReasonCode, reason } from "../report/verdict.ts";
import type { AcceptanceDuty, RequestClass } from "../requirements/acceptance-duties.ts";
import { dutyFor, PUBLIC_OWNER_ELIGIBILITY_RECORD_ID } from "../requirements/acceptance-duties.ts";
import type { PublicRefusalAnswer } from "../tests/public-refusal-answer.ts";
import { classifyPublicRefusalAnswer, isReportableErrorCode } from "../tests/public-refusal-answer.ts";
import { adapterMember } from "./adapter-members.ts";
import type { StopOutcome } from "./case-stop.ts";
import { stop } from "./case-stop.ts";
import type { ProductAnswer, SentParameters } from "./product-answer.ts";
import { decisionInput, unresolvedDecision } from "./stop.ts";
import { decodeWireDecision } from "./verdict-policy.ts";

type AnswerKind = "accepted" | "refused-public" | "refused-in-review" | "non-decision" | "malformed";
type RefusalForm = "required" | "wrong" | "unverified";

export interface DecodedAnswer {
  readonly code?: string;
  /** Shape-only captured exchange, not used to build reason text. */
  readonly exchange?: Evidence;
  readonly form?: RefusalForm;
  readonly kind: AnswerKind;
  readonly status: number;
}

export interface AnswerObservation {
  /** Present only when this binding already correlated the authorization answer with the request. */
  readonly authorization?: PublicRefusalAnswer;
  readonly body?: unknown;
  readonly exchange?: Evidence;
  /** Undefined means we did not capture whether it was present. */
  readonly hasLocation?: boolean;
  readonly interaction?: "before" | "after";
  readonly reportedErrorCode?: string;
  readonly status: number;
}

type Reply = Pick<AnswerObservation, "status" | "body" | "reportedErrorCode">;
export interface AnswerContract {
  readonly accepts: (reply: Reply) => boolean;
  readonly authorizationResponseRequired?: true;
  readonly refusal: (reply: Reply) => { readonly code: string; readonly form?: RefusalForm } | undefined;
}

/** ProductAnswer intentionally retains no raw body; a previous binding observation can supply more evidence. */
export function observedProductAnswer(answer: ProductAnswer): AnswerObservation {
  const code = reportableCode(answer.errorCode);
  return { status: answer.status, exchange: answer.exchange, ...(code && { reportedErrorCode: code }) };
}

const PDPP_ERROR_CODES: ReadonlySet<string> = new Set([
  "api_error",
  "authentication_error",
  "authorization_state.unsupported_legacy_shape",
  "blob_not_found",
  "cursor_expired",
  "disclosure_unavailable",
  "field_not_granted",
  "grant_expired",
  "grant_invalid",
  "grant_revoked",
  "grant_stream_not_allowed",
  "grant_time_range_exceeded",
  "insufficient_scope",
  "invalid_cursor",
  "invalid_expand",
  "not_found",
  "rate_limit_exceeded",
  "unknown_field",
  "unsupported_version",
]);

function reportableCode(code: string | undefined): string | undefined {
  return code !== undefined && (isReportableErrorCode(code) || PDPP_ERROR_CODES.has(code)) ? code : undefined;
}

const transportOnly = (status: number): boolean =>
  !Number.isInteger(status) || status < 200 || status === 408 || status === 429 || status >= 500;

/** Operation-specific success/refusal decoding; status alone never supplies a successful exchange. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: One ordered decode of an answer into the five kinds of §6.2.
export function decodeAnswer(observed: AnswerObservation, contract: AnswerContract): DecodedAnswer {
  const { status, authorization, exchange } = observed;
  const result = (kind: AnswerKind, code?: string, form?: RefusalForm): DecodedAnswer => {
    const safeCode = reportableCode(code);
    return { kind, status, ...(safeCode && { code: safeCode }), ...(form && { form }), ...(exchange && { exchange }) };
  };
  if (transportOnly(status)) {
    return result("non-decision");
  }
  if (
    contract.authorizationResponseRequired &&
    (status === 204 || (status === 302 && observed.hasLocation === false))
  ) {
    return result("malformed");
  }
  const refused = observed.interaction === "after" ? "refused-in-review" : "refused-public";
  if (authorization !== undefined) {
    const decision = classifyPublicRefusalAnswer(authorization);
    if (authorization.kind === "terminal-error") {
      if (decision.kind === "unanswered" || authorization.form?.kind === "unverified") {
        return result("non-decision", authorization.code);
      }
      return result(refused, authorization.code, authorization.form?.kind === "wrong" ? "wrong" : "required");
    }
    if (authorization.kind === "issued" && decision.kind === "accepted" && status < 400) {
      if (authorization.form?.kind === "unverified") {
        return result("non-decision");
      }
      return result(authorization.form?.kind === "wrong" ? "malformed" : "accepted");
    }
  }
  const refusal = status >= 400 ? contract.refusal(observed) : undefined;
  const decision = decodeWireDecision(
    { ...observed, body: observed.body },
    {
      accepted: () => (contract.accepts(observed) ? true : undefined),
      refused: () => refusal?.code,
    },
    "A decoded, attributable decision for the request"
  );
  switch (decision.decision) {
    case "accepted":
      return result("accepted");
    case "refused":
      return result(refused, decision.code, refusal?.form);
    case "non-decision":
      return result("non-decision");
    default:
      return result(status < 300 ? "malformed" : "non-decision");
  }
}

export type Translation =
  | { readonly kind: "direct" | "verified" }
  | { readonly kind: "unreported"; readonly member: string }
  | {
      readonly kind: "mismatch";
      readonly member: string;
      readonly parameter: string;
      readonly asked: unknown;
      readonly sent: unknown;
    };

export function compareSentParameters(member: string, asked: SentParameters, sent?: SentParameters): Translation {
  if (sent === undefined) {
    return { kind: "unreported", member };
  }
  const keys = [...new Set([...Object.keys(asked), ...Object.keys(sent)])].sort((left, right) =>
    left.localeCompare(right)
  );
  for (const parameter of keys) {
    if (
      Object.hasOwn(asked, parameter) !== Object.hasOwn(sent, parameter) ||
      !isDeepStrictEqual(asked[parameter], sent[parameter])
    ) {
      return { kind: "mismatch", member, parameter, asked: asked[parameter], sent: sent[parameter] };
    }
  }
  return { kind: "verified" };
}

export type ProbeControl =
  | { readonly kind: "accepted" | "non-decision"; readonly status?: number; readonly code?: string }
  | { readonly kind: "refused"; readonly violation: BlockingViolation };

export type SentRequest =
  | {
      readonly kind: "valid";
      readonly grammarFinding?: string;
      /** The suite proved that this review step is resolving a selection in the retained declaration. */
      readonly reviewResolution?: "declared-selection";
      /**
       * The request names a preset or a suggested view by the id the retained declaration gives it (proved against that
       * declaration). A preset is a duty on the product (Core 782, 1096, 1244); a view is advisory (Core 916).
       */
      readonly declaredName?: "preset" | "view";
    }
  | { readonly kind: "owner-dependent"; readonly when: "owner-dependent" | "local-policy" }
  | { readonly kind: "invalid"; readonly recordId: string; readonly control: ProbeControl };

interface RequestedExchange {
  readonly answer: DecodedAnswer;
  readonly requestClass: RequestClass;
  readonly sent: SentRequest;
  readonly stage: AcceptanceDuty["stage"];
  readonly translation: Translation;
}

interface ControlExchange {
  readonly answer: DecodedAnswer;
  readonly control: string;
}

export type AttributionInput = RequestedExchange | ControlExchange;
export type Attribution =
  | {
      readonly proceed: true;
      readonly pass?: { readonly recordId: string; readonly evidence: EvidenceOfCondition };
    }
  | { readonly fail: BlockingViolation; readonly dependent?: StopOutcome }
  | StopOutcome;

const SAFE_NAME = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/u;
const safeName = (value: string, fallback: string) => (SAFE_NAME.test(value) ? value : fallback);

function answerText(answer: DecodedAnswer): string {
  const code = reportableCode(answer.code);
  return answer.status === 0 ? "no response" : `HTTP ${answer.status}${code ? ` ${code}` : ""}`;
}

function requestEvidence(input: AttributionInput): EvidenceOfCondition {
  const source = "control" in input ? safeName(input.control, "adapter control") : input.requestClass;
  const sent =
    "control" in input
      ? "The adapter called the named setup control."
      : `The suite used a ${input.sent.kind} request at the ${input.stage} stage (translation: ${input.translation.kind}).`;
  return [
    { source, observation: sent },
    { source, observation: `The product answered ${answerText(input.answer)} (${input.answer.kind}).` },
  ];
}

const pass = (recordId: string | undefined, evidence: EvidenceOfCondition): Attribution => ({
  proceed: true,
  ...(recordId !== undefined && { pass: { recordId, evidence } }),
});

function violation(
  recordId: string,
  detail: string,
  evidence: EvidenceOfCondition,
  hasDependents: boolean
): Attribution {
  const fail = { recordId, detail, evidence };
  return {
    fail,
    ...(hasDependents && { dependent: stop.blockedBy(fail, "This assertion needs that request to succeed.").outcome }),
  };
}

function shape(value: unknown): string {
  if (value === undefined) {
    return "missing";
  }
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return "an array";
  }
  return typeof value === "object" ? "an object" : `a ${typeof value}`;
}

function mismatchText(translation: Extract<Translation, { kind: "mismatch" }>): string {
  const member = safeName(translation.member, "The adapter");
  const parameter = safeName(translation.parameter, "a request parameter");
  return `${member} sent ${parameter} as ${shape(translation.sent)}; the suite asked for ${shape(translation.asked)}. The values did not match.`;
}

function undecided(input: AttributionInput): StopOutcome {
  const receipt = input.answer;
  const answered = answerText(receipt);
  const need =
    "control" in input
      ? reason.control(input.control, `The setup control ${input.control} needs a deciding answer; it got ${answered}.`)
      : reason.input(
          decisionInput(`${input.requestClass}:${input.stage}`, receipt.status),
          `A deciding answer for ${input.requestClass} at ${input.stage}; the product answered ${answered}.`
        );
  // Only an observed authorization response can supply a registered protocol retry code.
  const code = receipt.status >= 300 && receipt.status < 400 ? receipt.code : undefined;
  return unresolvedDecision(
    { status: receipt.status, ...(code !== undefined && { code }) },
    need,
    `The product answered ${answered}, which does not decide the request. Run the case again.`,
    requestEvidence(input)
  );
}

function attributeControl(input: ControlExchange): Attribution {
  if (adapterMember(input.control)?.kind !== "control") {
    return stop.suiteError("The suite did not register this operation as a setup control.").outcome;
  }
  if (transportOnly(input.answer.status) || input.answer.kind === "non-decision") {
    return undecided(input);
  }
  if (input.answer.kind === "accepted") {
    return { proceed: true };
  }
  return stop.control(
    input.control,
    `The setup control ${input.control} answered ${answerText(input.answer)} and did not establish the fixture.`
  ).outcome;
}

function attributeProbe(
  input: RequestedExchange & { readonly sent: Extract<SentRequest, { kind: "invalid" }> }
): Attribution {
  const { answer, sent, translation } = input;
  if (translation.kind !== "direct" || parseReasonCode(`blocked-by:${sent.recordId}`) === undefined) {
    return stop.suiteError("A refusal probe needs its own rule and the original, deliberately invalid request.")
      .outcome;
  }
  const evidence = requestEvidence(input);
  if (answer.kind === "accepted") {
    return violation(sent.recordId, "The product accepted the deliberately invalid request.", evidence, false);
  }
  if (sent.control.kind === "refused") {
    return stop.blockedBy(sent.control.violation, "The valid control did not reach the operation under test.").outcome;
  }
  if (sent.control.kind === "non-decision") {
    return unresolvedDecision(
      sent.control,
      reason.fixture(`valid-control:${sent.recordId}`, "The refusal probe needs an independently deciding valid control."),
      "The valid control did not decide the operation. Run the case again.",
      evidence
    );
  }
  if (answer.kind === "malformed" || answer.form === "wrong") {
    return violation(sent.recordId, "The product did not return the required refusal form.", evidence, false);
  }
  if (answer.form === "required") {
    return pass(sent.recordId, evidence);
  }
  return stop.suiteError("The refusal probe did not record whether the required refusal form was observed.").outcome;
}

/** Pure attribution. A known suite/adapter fault takes precedence over what the product answered. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The §6.3 state table, one branch per row.
export function attributeAnswer(input: AttributionInput): Attribution {
  if ("control" in input) {
    return attributeControl(input);
  }
  const { requestClass, stage, sent, translation, answer } = input;
  if (sent.kind === "valid" && sent.grammarFinding !== undefined) {
    const finding = safeName(sent.grammarFinding, "request grammar");
    return stop.suiteError(`The suite built an invalid request: ${finding}.`).outcome;
  }
  if (translation.kind === "mismatch") {
    return stop.adapterError(mismatchText(translation)).outcome;
  }
  if (transportOnly(answer.status) || answer.kind === "non-decision") {
    return undecided(input);
  }
  if (translation.kind === "unreported") {
    if (answer.kind === "accepted") {
      return { proceed: true };
    }
    return stop.adapterError(
      `${safeName(translation.member, "The adapter")} translates this request; report the parameters it sent (PlayedEntry.sentParameters).`
    ).outcome;
  }
  if (sent.kind === "invalid") {
    return attributeProbe({ ...input, sent });
  }
  const duty = dutyFor(requestClass, stage);
  const evidence = requestEvidence(input);
  if (answer.kind === "accepted") {
    return pass(sent.kind === "valid" ? duty?.mustAccept?.recordId : undefined, evidence);
  }
  if (sent.kind === "owner-dependent") {
    if (
      requestClass === "authorization-request" &&
      stage === "public" &&
      sent.when === "owner-dependent" &&
      answer.kind === "refused-public" &&
      answer.code === "invalid_authorization_details"
    ) {
      return violation(
        PUBLIC_OWNER_ELIGIBILITY_RECORD_ID,
        "The public refusal treated owner-dependent eligibility as malformed authorization details.",
        evidence,
        true
      );
    }
    const may = duty?.mayRefuse?.find(({ when }) => when === sent.when);
    if (answer.kind === "refused-in-review" && answer.form === "required" && answer.code === "access_denied" && may) {
      return stop.fixture(
        may.fixture,
        `Core ${may.citation.coreLine} permits this refusal; arrange the named eligible fixture.`
      ).outcome;
    }
  } else if (
    duty?.mustAccept &&
    (answer.kind !== "refused-in-review" || stage === "after-approval" || requestClass === "owner-review-resolution")
  ) {
    const detail =
      answer.kind === "malformed"
        ? `The product answered ${answerText(answer)}, not the required authorization or operation response.`
        : `The product refused the valid request with ${answerText(answer)}.`;
    return violation(duty.mustAccept.recordId, detail, evidence, true);
  }
  return stop.suiteError(`No acceptance duty recorded for ${requestClass}/${stage} and this answer stage.`).outcome;
}

/** An observed review refusal alone does not establish a duty to accept it. */
function reviewEvidenceMissing(): StopOutcome {
  return stop.input(
    "owner-review-acceptance-evidence",
    "The owner review answered HTTP 400. Establish the retained declaration, request validity and policy or fixture before attributing this refusal."
  ).outcome;
}

function reviewRefusalClass(request: SentRequest, answer: DecodedAnswer): RequestClass {
  // Owner-dependent denials reuse the existing authenticated authorization acceptance table.
  if (request.kind === "owner-dependent") {
    return "authorization-request";
  }
  // Core 1244 applies to a proved resolution step, not every owner's review request.
  if (
    request.kind === "valid" &&
    request.reviewResolution === "declared-selection" &&
    answer.kind === "refused-in-review" &&
    answer.code === "invalid_authorization_details"
  ) {
    return "owner-review-resolution";
  }
  // Core 782 gives each preset an `id` and 1244 requires the review to expand a declared preset: a refusal of a request
  // that names one by that id breaks the duty whatever error code the product gave.
  if (request.kind === "valid" && request.declaredName === "preset" && answer.kind === "refused-in-review") {
    return "owner-review-resolution";
  }
  return "owner-review";
}

/** A suggested view the product declined at review: named by its declared id, request otherwise valid and translated as asked. */
function viewDeclined(request: SentRequest, translation: Translation): boolean {
  return (
    request.kind === "valid" &&
    request.declaredName === "view" &&
    request.grammarFinding === undefined &&
    translation.kind !== "mismatch" &&
    translation.kind !== "unreported"
  );
}

/** A registry member and suite-owned evidence are both needed: a status alone cannot prove a duty. */
export function attributeProductAnswer(answer: ProductAnswer): Attribution | undefined {
  const member = adapterMember(answer.member);
  const { attribution } = answer;
  if (member?.kind === "control") {
    // A setup control is not a Core exchange: its answer needs no request provenance (rows K1 and K2).
    // A thrown answer is, by construction, one the adapter did not accept; only a transport failure decides nothing.
    const { status, exchange, reportedErrorCode } = observedProductAnswer(answer);
    return attributeAnswer({
      control: answer.member,
      answer: {
        kind: transportOnly(status) ? "non-decision" : "refused-public",
        status,
        ...(reportedErrorCode && { code: reportedErrorCode }),
        ...(exchange && { exchange }),
      },
    });
  }
  const ownerReview = member?.requestClass === "owner-review" && answer.status === 400;
  if (!(member && attribution)) {
    return ownerReview ? reviewEvidenceMissing() : undefined;
  }
  const interaction = ownerReview ? "after" : attribution.interaction;
  const decoded = decodeAnswer(
    {
      ...observedProductAnswer(answer),
      ...(interaction === undefined ? {} : { interaction }),
      ...(attribution.hasLocation === undefined ? {} : { hasLocation: attribution.hasLocation }),
    },
    {
      ...(member.requestClass === "authorization-request" ? { authorizationResponseRequired: true as const } : {}),
      accepts: () => false,
      refusal: ({ reportedErrorCode }) =>
        reportedErrorCode === undefined
          ? undefined
          : { code: reportedErrorCode, ...(attribution.refusalForm && { form: attribution.refusalForm }) },
    }
  );
  const requestClass = ownerReview ? reviewRefusalClass(attribution.request, decoded) : member.requestClass;
  if (ownerReview && viewDeclined(attribution.request, attribution.translation)) {
    return stop.input(
      "capability:suggested-view-declined",
      "The owner review refused a request that names a suggested view by its declared id. Core 916 makes views advisory: the authorization server is authoritative for which selections it will resolve, so this refusal is not a violation."
    ).outcome;
  }
  if (
    ownerReview &&
    requestClass === "owner-review" &&
    !(attribution.request.kind === "valid" && attribution.request.grammarFinding !== undefined) &&
    attribution.translation.kind !== "mismatch" &&
    attribution.translation.kind !== "unreported"
  ) {
    return reviewEvidenceMissing();
  }
  return attributeAnswer({
    requestClass,
    stage: member.stage,
    sent: attribution.request,
    translation: attribution.translation,
    answer: decoded,
  });
}
