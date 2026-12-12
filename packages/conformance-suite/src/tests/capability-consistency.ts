// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isProductAnswerNonDecision } from "../harness/product-answer.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { INPUT, reason, worstVerdict } from "../report/verdict.ts";
import type { ConsistencyItem } from "../requirements/capability-consistency.ts";
import { CAPABILITY_CONSISTENCY } from "../requirements/capability-consistency.ts";

export type CapabilityAnswers = Readonly<Partial<Record<ConsistencyItem, boolean | null>>>;

interface CapturedReply {
  readonly body: unknown;
  readonly status: number;
}

export interface CapabilityObservations {
  /** The expected issuer comes from the target binding, not this reply. */
  readonly authorizationMetadata?: CapturedReply & { readonly expectedIssuer: string };
  /** A captured response from a known Core read, not inferred from the answer. */
  readonly resourceRead?: CapturedReply & { readonly kind: "stream-list" | "stream-metadata" | "record-list" };
  /**
   * A completed view selection and its matched selection control. The expected
   * fields are established independently of both product results. Only frozen
   * fields from the observed result are needed here; no tokens or records.
   */
  readonly viewSelection?: {
    readonly status: number;
    readonly expectedViewFields: readonly string[];
    readonly observedViewFields: unknown;
    readonly observedNoViewFields: unknown;
  };
}

type Signal =
  | { readonly kind: "observed"; readonly supported: boolean }
  | { readonly kind: "unobserved" }
  | { readonly kind: "retry"; readonly status: number };

type Finding = {
  readonly item: ConsistencyItem;
  readonly answer: boolean | null;
} & (
  | { readonly outcome: "pass"; readonly observation: string }
  | { readonly outcome: "fail"; readonly observation: string; readonly reason: Reason<"violation"> }
  | { readonly outcome: "inconclusive"; readonly reason: Reason<"rerun"> }
  | { readonly outcome: "not-run"; readonly reason: Reason<NeedCode> }
);

const noObservation = { kind: "unobserved" } as const;
const observed = (supported: boolean): Signal => ({ kind: "observed", supported });

const object = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;

function distinctStrings(value: unknown): Set<string> | undefined {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every((entry): entry is string => typeof entry === "string" && entry.length > 0 && entry === entry.trim())
  ) {
    return;
  }
  const result = new Set(value);
  return result.size === value.length ? result : undefined;
}

/** Existence in an issuer-bound document is a sign of advertising, not a successful protocol trial. */
function hasEndpoint(value: unknown): boolean {
  if (typeof value !== "string" || value !== value.trim()) {
    return false;
  }
  const uri = URL.parse(value);
  return (
    !!uri && (uri.protocol === "https:" || uri.protocol === "http:") && !uri.username && !uri.password && !uri.hash
  );
}

const confidentialMethods = new Set([
  "client_secret_basic",
  "client_secret_post",
  "client_secret_jwt",
  "private_key_jwt",
  "self_signed_tls_client_auth",
  "tls_client_auth",
]);

function advertisesSeveralUiLanguages(value: unknown): boolean {
  const locales = distinctStrings(value);
  if (!locales) {
    return false;
  }
  try {
    return Intl.getCanonicalLocales([...locales]).length > 1;
  } catch (error) {
    if (!(error instanceof RangeError)) {
      throw error;
    }
    return false;
  }
}

function signalAfterResponse(reply: { readonly status: number } | undefined, measure: () => Signal): Signal {
  if (!reply) {
    return noObservation;
  }
  if (isProductAnswerNonDecision(reply.status)) {
    return { kind: "retry", status: reply.status };
  }
  return reply.status === 200 ? measure() : noObservation;
}

function metadataSignal(item: ConsistencyItem, reply: CapabilityObservations["authorizationMetadata"]): Signal {
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: One switch maps each item to its own metadata member; splitting it would scatter that one table.
  return signalAfterResponse(reply, () => {
    const document = object(reply?.body);
    if (!(reply && document && hasEndpoint(reply.expectedIssuer)) || document.issuer !== reply.expectedIssuer) {
      return noObservation;
    }
    switch (item) {
      case "token-revocation":
        return hasEndpoint(document.revocation_endpoint) ? observed(true) : noObservation;
      case "localized-review":
        // One default locale, or omission of this SHOULD member, proves no absence.
        return advertisesSeveralUiLanguages(document.ui_locales_supported) ? observed(true) : noObservation;
      case "refresh-tokens": {
        // Only an explicit, well-formed advertised inventory is a bounded negative.
        const grants = distinctStrings(document.grant_types_supported);
        return grants ? observed(grants.has("refresh_token")) : noObservation;
      }
      case "par":
        return hasEndpoint(document.pushed_authorization_request_endpoint) ? observed(true) : noObservation;
      case "confidential-clients": {
        const methods = distinctStrings(document.token_endpoint_auth_methods_supported);
        if (!methods) {
          return noObservation;
        }
        if ([...methods].some((method) => confidentialMethods.has(method))) {
          return observed(true);
        }
        return methods.size === 1 && methods.has("none") ? observed(false) : noObservation;
      }
      default:
        return noObservation;
    }
  });
}

function freshnessSignal(reply: CapabilityObservations["resourceRead"]): Signal {
  return signalAfterResponse(reply, () => {
    const body = object(reply?.body);
    if (!(body && reply)) {
      return noObservation;
    }
    if (reply.kind === "stream-metadata") {
      return body.object === "stream_metadata" && Array.isArray(body.freshness) ? observed(true) : noObservation;
    }
    if (body.object !== "list" || !Array.isArray(body.data)) {
      return noObservation;
    }
    if (reply.kind === "record-list") {
      return Array.isArray(body.freshness) ? observed(true) : noObservation;
    }
    return body.data.some((entry) => {
      const stream = object(entry);
      return stream?.object === "stream" && Array.isArray(stream.freshness);
    })
      ? observed(true)
      : noObservation;
  });
}

const equalFields = (left: Set<string>, right: Set<string>): boolean =>
  left.size === right.size && [...left].every((field) => right.has(field));

function viewSignal(reply: CapabilityObservations["viewSelection"]): Signal {
  return signalAfterResponse(reply, () => {
    const expected = distinctStrings(reply?.expectedViewFields);
    const selected = distinctStrings(reply?.observedViewFields);
    const withoutView = distinctStrings(reply?.observedNoViewFields);
    // A successful HTTP response alone can mean that the request was staged or
    // the view was ignored. The independent control must discriminate these.
    return expected && selected && withoutView && equalFields(selected, expected) && !equalFields(withoutView, expected)
      ? observed(true)
      : noObservation;
  });
}

function findSignal(item: ConsistencyItem, observations: CapabilityObservations): Signal {
  if (item === "freshness") {
    return freshnessSignal(observations.resourceRead);
  }
  if (item === "views") {
    return viewSignal(observations.viewSelection);
  }
  return metadataSignal(item, observations.authorizationMetadata);
}

/** Check one maker answer against already captured observations; never sends a request or changes selection. */
export function checkCapabilityConsistency(
  item: ConsistencyItem,
  answers: CapabilityAnswers,
  observations: CapabilityObservations
): Finding {
  const answer = answers[item];
  const { observation } = CAPABILITY_CONSISTENCY.items[item];
  if (typeof answer !== "boolean") {
    return {
      item,
      answer: null,
      outcome: "not-run",
      reason: reason.control(INPUT.capability(item), `Supply the capability answer for ${item}.`),
    };
  }
  const signal = findSignal(item, observations);
  if (signal.kind === "retry") {
    return {
      item,
      answer,
      outcome: "inconclusive",
      reason: reason.rerun(`${item}: HTTP ${signal.status} did not decide the observation; run the check again.`),
    };
  }
  if (signal.kind === "unobserved") {
    return {
      item,
      answer,
      outcome: "not-run",
      reason: reason.fixture(
        item,
        `Supply a bound observation of ${observation}; an unobserved feature is not absent.`
      ),
    };
  }
  const words = signal.supported
    ? `Observed ${observation} indicating support.`
    : `The explicit ${observation} inventory did not list support.`;
  return signal.supported === answer
    ? { item, answer, observation: words, outcome: "pass" }
    : {
        item,
        answer,
        observation: words,
        outcome: "fail",
        reason: reason.violation(`${item}: maker answered ${answer ? "yes" : "no"}. ${words}`),
      };
}

/** One diagnostic result for downstream hosts. It does not add a Core record or affect selection. */
export function capabilityConsistencyReport(answers: CapabilityAnswers, observations: CapabilityObservations) {
  const items = Object.keys(CAPABILITY_CONSISTENCY.items) as ConsistencyItem[];
  const findings = items.map((item) => checkCapabilityConsistency(item, answers, observations));
  return {
    caseId: CAPABILITY_CONSISTENCY.id,
    findings,
    outcome: worstVerdict(["pass", ...findings.map(({ outcome }) => outcome)]),
  };
}
