// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { AsyncLocalStorage } from "node:async_hooks";
import type { AssertionOutcome } from "../report/result.ts";
import { isBootCredentialAdoptionError } from "./boot-adoption-error.ts";

type Failure = Extract<AssertionOutcome, { readonly outcome: "fail" }>;

interface DecisionInput {
  readonly body: unknown;
  readonly status: number;
}
interface DecisionContract<T> {
  readonly accepted: (response: DecisionInput) => T | undefined;
  readonly refused: (response: DecisionInput) => string | undefined;
  /** For operations that define what an otherwise non-decisive redirect means. */
  readonly signedDelivery?: (response: DecisionInput) => T | undefined;
}
export type WireDecision<T> =
  | { readonly decision: "accepted"; readonly value: T }
  | { readonly decision: "refused"; readonly code: string }
  | { readonly decision: "non-decision" | "undecodable"; readonly lacks: string };

/** Transfer status that cannot independently decide a protocol duty. */
export const cannotDecideFromWire = (status: number): boolean =>
  !Number.isInteger(status) ||
  status < 200 ||
  (status >= 300 && status < 400) ||
  status === 408 ||
  status === 429 ||
  status >= 500;

/** HTTP alone cannot settle a protocol question unless the operation's contract explicitly says so. */
export function decodeWireDecision<T>(
  response: DecisionInput,
  contract: DecisionContract<T>,
  lacks: string
): WireDecision<T> {
  if (!lacks.trim()) {
    throw new TypeError("A wire decision must name its missing input.");
  }
  const { status } = response;
  if (status === 302 && contract.signedDelivery) {
    const signed = contract.signedDelivery(response);
    if (signed !== undefined) {
      return { decision: "accepted", value: signed };
    }
  }
  if (cannotDecideFromWire(status)) {
    return { decision: "non-decision", lacks };
  }
  if (status < 300) {
    const value = contract.accepted(response);
    if (value !== undefined) {
      return { decision: "accepted", value };
    }
  } else {
    const code = contract.refused(response);
    if (code?.trim()) {
      return { decision: "refused", code };
    }
  }
  return { decision: "undecodable", lacks };
}

interface RecordedFailure {
  first?: Failure;
}
const scope = new AsyncLocalStorage<RecordedFailure>();

/** Only a caller that already decoded and attributed a wrong decision may call this. */
export function recordDecodedFailure(source: string, detail: string, exchange?: string): void {
  const recorded = scope.getStore();
  if (recorded && !recorded.first && source.trim() && detail.trim()) {
    const evidence: Failure["evidence"] = exchange
      ? [
          { source, observation: detail },
          { source, observation: exchange },
        ]
      : [{ source, observation: detail }];
    recorded.first = { outcome: "fail", detail, evidence };
  }
}

/**
 * This recorder belongs to one unambiguous assertion only. Never apply an
 * unlabelled decoded fault to a multi-record case or another concurrent case.
 */
export function withSingleAssertionRecorder<T>(
  run: () => Promise<T> | T,
  _isMissingObservation: (error: unknown) => boolean
): Promise<T | Failure> {
  const recorded: RecordedFailure = {};
  return scope.run(recorded, async () => {
    try {
      const result = await run();
      return recorded.first ?? result;
    } catch (error) {
      if (isBootCredentialAdoptionError(error)) throw error;
      if (recorded.first) {
        return recorded.first;
      }
      throw error;
    }
  });
}
