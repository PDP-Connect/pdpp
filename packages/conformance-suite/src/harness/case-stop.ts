// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How a case stops without a verdict on the product, and how an adapter hands a product answer to the suite.
//
// A case, a kit helper or an adapter that cannot reach a verdict throws a `CaseStop`, which carries its typed outcome
// (Not run, Inconclusive or Error with a reason code). An adapter that calls the product never turns a refusal into a
// missing input: it throws `ProductAnswer` (or goes through `adapterStep`) and the suite decides what the answer means.
// Only the suite knows whether Core required the product to accept the request (NORMS v3 Rule 5).

import type { Evidence } from "../report/result.ts";
import { parseReasonCode, reason } from "../report/verdict.ts";
import type { SentParameters } from "./product-answer.ts";
import { isProductAnswerNonDecision, ProductAnswer, validProductMember } from "./product-answer.ts";
import type { StopOutcome } from "./stop.ts";
import { BootCredentialAdoptionError } from "./case-channel-client.ts";
import { CaseStop, decisionInput, stop, unresolvedDecision } from "./stop.ts";

export type { StopOutcome } from "./stop.ts";
export { CaseStop, established, needed, stop } from "./stop.ts";

/** A stop the suite already knows how to classify: a typed stop, or a product's answer to a setup step. */
export function isStop(error: unknown): error is CaseStop | ProductAnswer {
  return error instanceof CaseStop || error instanceof ProductAnswer;
}

/** Adoption failure is never wrapped as an adapter/control stop: it must reach the runner as itself. */
export function isBootCredentialAdoptionError(error: unknown): error is BootCredentialAdoptionError {
  return error instanceof BootCredentialAdoptionError;
}

/** The exchange a stop kept, as an evidence list. */
export function stopEvidence(error: CaseStop | ProductAnswer): readonly Evidence[] {
  return error.exchange ? [error.exchange] : [];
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
 * What a thrown stop or product answer reaches, or undefined for any other error. An undecided answer is a rerun
 * only on transient evidence; otherwise name the input the observation lacks. With no acceptance duty registered
 * the suite cannot say the product was wrong to refuse.
 */
export function stopOutcomeOf(error: CaseStop | ProductAnswer): StopOutcome;
export function stopOutcomeOf(error: unknown): StopOutcome | undefined;
export function stopOutcomeOf(error: unknown): StopOutcome | undefined {
  if (error instanceof BootCredentialAdoptionError) {
    // A runner failure, not a missing input and not a rerun: the transition already happened, so no caller
    // may retry it; the run takes the exit-70 path (error.exitCode) rather than judging the product.
    return stop.suiteError(error.message, error).outcome;
  }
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
    return unresolvedDecision(
      { status: error.status },
      reason.input(
        decisionInput(error.member, error.status),
        `A deciding response to ${error.member} is required; HTTP ${error.status} did not provide one.`
      ),
      `${error.message}, which decides nothing; run the case again.`,
      [{ source: error.member, observation: error.message }]
    );
  }
  const diagnostic = error.diagnostic ? ` The product reported: “${error.diagnostic}”.` : "";
  return {
    outcome: "not-run",
    reason: reason.productAnswered(
      error.member,
      `The product answered HTTP ${error.status}${error.errorCode ? ` (${error.errorCode})` : ""} to the ${error.member} step.${diagnostic} Make that step succeed before running the case again.`
    ),
  };
}
