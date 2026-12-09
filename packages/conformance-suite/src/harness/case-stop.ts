// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How a case stops without a verdict on the product, and how an adapter hands a product answer to the suite.
//
// A case, a kit helper or an adapter that cannot reach a verdict throws a `CaseStop`, which carries its typed outcome
// (Not run, Inconclusive or Error with a reason code). An adapter that calls the product never turns a refusal into a
// missing input: it throws `ProductAnswer` (or goes through `adapterStep`) and the suite decides what the answer means.
// Only the suite knows whether Core required the product to accept the request (NORMS v3 Rule 5).

import type { AssertionEvidence, AssertionOutcome, BlockingViolation } from "../report/result.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { parseReasonCode, reason } from "../report/verdict.ts";
import type { SentParameters } from "./product-answer.ts";
import { isProductAnswerNonDecision, ProductAnswer, validProductMember } from "./product-answer.ts";

/** The outcomes a case reaches when it stops. */
export type StopOutcome = Extract<AssertionOutcome, { outcome: "not-run" | "inconclusive" | "error" }>;

/** Thrown by a case, a kit helper or an adapter when the case cannot reach a verdict. Carries its typed outcome. */
export class CaseStop extends Error {
  readonly outcome: StopOutcome;

  constructor(outcome: StopOutcome, options?: ErrorOptions) {
    super(outcome.reason.text, options);
    this.name = "CaseStop";
    this.outcome = outcome;
  }
}

/** The one way to build a stop. `throw stop.control("owner-review.approve", "...")`. */
export const stop = {
  control: (op: string, text: string) => new CaseStop({ outcome: "not-run", reason: reason.control(op, text) }),
  input: (name: string, text: string) => new CaseStop({ outcome: "not-run", reason: reason.input(name, text) }),
  fixture: (name: string, text: string) => new CaseStop({ outcome: "not-run", reason: reason.fixture(name, text) }),
  rerun: (text: string, evidence?: readonly AssertionEvidence[]) =>
    new CaseStop({ outcome: "inconclusive", reason: reason.rerun(text), ...(evidence && { evidence }) }),
  /** The case set up a precondition another record owns, and observed that duty violated. */
  blockedBy: (violation: BlockingViolation, text: string) =>
    parseReasonCode(`blocked-by:${violation.recordId}`)
      ? new CaseStop({ outcome: "not-run", reason: reason.blockedBy(violation.recordId, text), violation })
      : new CaseStop({ outcome: "error", reason: reason.suiteError("The blocking record ID is malformed.") }),
  adapterError: (text: string, cause?: unknown) =>
    new CaseStop({ outcome: "error", reason: reason.adapterError(text) }, cause === undefined ? undefined : { cause }),
  suiteError: (text: string, cause?: unknown) =>
    new CaseStop({ outcome: "error", reason: reason.suiteError(text) }, cause === undefined ? undefined : { cause }),
};

/** A value the case needs. Absent means the adapter has not bound the operation, or the run lacks the input. */
export function needed<T>(value: T | null | undefined, need: Reason<NeedCode>): T {
  if (value === null || value === undefined) {
    throw new CaseStop({ outcome: "not-run", reason: need });
  }
  return value;
}

export interface AdapterStepOptions {
  /** Statuses that are not a refusal. Default: 2xx. A redirect that carries meaning (an authorization response) is listed here. */
  readonly accept?: (status: number) => boolean;
  readonly request?: { readonly method: string; readonly url: string };
  readonly sent?: SentParameters;
}

const isSuccess = (status: number) => status >= 200 && status < 300;

/**
 * Every product call in an adapter goes through here, or throws `ProductAnswer` itself. A status outside `accept`
 * throws the answer unchanged, and so does a transport failure (status 0). The adapter never maps an answer to a
 * missing input.
 */
export async function adapterStep(
  member: string,
  call: () => Promise<Response>,
  options: AdapterStepOptions = {}
): Promise<Response> {
  const { accept = isSuccess, request, sent } = options;
  let response: Response;
  try {
    response = await call();
  } catch (error) {
    throw new ProductAnswer(member, { ...(request && { request }), ...(sent && { sent }), cause: error });
  }
  if (accept(response.status)) {
    return response;
  }
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined);
  await response.body?.cancel().catch(() => undefined);
  const asked = request ?? (response.url ? { method: "(not recorded)", url: response.url } : undefined);
  throw new ProductAnswer(member, {
    status: response.status,
    body,
    headers: response.headers,
    ...(asked && { request: asked }),
    ...(sent && { sent }),
  });
}

/**
 * What a thrown stop or product answer reaches, or undefined for any other error. A product answer that decides
 * nothing (no response, 408, 429 or 5xx) is Inconclusive. Any other answer, including a redirect, is a product
 * answer. With no acceptance duty registered the suite cannot say the product was wrong to refuse.
 */
export function stopOutcomeOf(error: CaseStop | ProductAnswer): StopOutcome;
export function stopOutcomeOf(error: unknown): StopOutcome | undefined;
export function stopOutcomeOf(error: unknown): StopOutcome | undefined {
  if (error instanceof CaseStop) {
    return parseReasonCode(error.outcome.reason.code)
      ? error.outcome
      : stop.suiteError("The case stop reason key is malformed.").outcome;
  }
  if (!(error instanceof ProductAnswer)) {
    return;
  }
  if (!validProductMember(error.member)) {
    return stop.suiteError("The adapter member key is malformed.").outcome;
  }
  if (isProductAnswerNonDecision(error.status)) {
    return {
      outcome: "inconclusive",
      reason: reason.rerun(`${error.message}, which decides nothing; run the case again.`),
      evidence: [{ source: error.member, observation: error.message }],
    };
  }
  return {
    outcome: "not-run",
    reason: reason.productAnswered(
      error.member,
      `The product answered HTTP ${error.status} to the ${error.member} step. Make that step succeed before running the case again.`
    ),
  };
}
