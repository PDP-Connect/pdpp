// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionOutcome } from "../report/result.ts";
import { type NeedCode, type Reason, reason } from "../report/verdict.ts";

export const ORDINARY_PUSHED_CONSENT_RECORD = "6.12-23";
export const ORDINARY_PUSHED_CONSENT_CASE = "AS-52/pushed-request-captures-are-owner-independent";

type EventKind = "pushed-request-accepted" | "owner-authentication-confirmed" | "owner-decision";

interface ConsentEvent {
  readonly kind: EventKind;
  readonly transactionAlias: string;
  readonly order: number;
}

interface ConsentSubject {
  readonly releaseDigest: string;
  readonly transactionAlias: string;
}

export interface OrdinaryPushedConsentReceipt extends ConsentSubject {
  readonly provenance: "independent-authorized-pushed-capture";
  /** The authorized observer covered this ordinary request through the owner decision without missing steps. */
  readonly complete: boolean;
  readonly events: readonly ConsentEvent[];
}

/** Saved inputs from the authorized capture; the subject pin is independent of the candidate receipt. */
export interface OrdinaryPushedConsentFixture {
  readonly subject: ConsentSubject;
  readonly receipt: OrdinaryPushedConsentReceipt;
}

export type OrdinaryPushedConsentVerdict =
  | Extract<AssertionOutcome, { outcome: "pass" | "fail" }>
  | { readonly outcome: "not-run"; readonly reason: Reason<NeedCode> };

/** Judge one independently captured ordinary flow. This does not initiate authorization or cover other entry paths. */
export function judgeOrdinaryPushedConsent(
  receipt: OrdinaryPushedConsentReceipt | null | undefined,
  subject: ConsentSubject | null | undefined,
): OrdinaryPushedConsentVerdict {
  const gap = (): OrdinaryPushedConsentVerdict => ({
    outcome: "not-run",
    reason: reason.control(
      "authorization.ordinaryPushedConsentReceipt",
      "An independently observed, complete correlation from the ordinary pushed receipt to separate owner authentication and decision.",
    ),
  });
  if (receipt?.provenance !== "independent-authorized-pushed-capture" ||
      receipt.complete !== true || typeof subject?.releaseDigest !== "string" ||
      !/^[0-9a-f]{64}$/u.test(subject.releaseDigest) ||
      typeof subject.transactionAlias !== "string" || !subject.transactionAlias.trim() ||
      receipt.releaseDigest !== subject.releaseDigest || receipt.transactionAlias !== subject.transactionAlias ||
      !Array.isArray(receipt.events) || receipt.events.length !== 3) {
    return gap();
  }
  const events = new Map<EventKind, number>();
  const orders = new Set<number>();
  for (const event of receipt.events) {
    if (event?.transactionAlias !== subject.transactionAlias ||
        !Number.isSafeInteger(event.order) || event.order < 0 || orders.has(event.order) ||
        (event.kind !== "pushed-request-accepted" &&
          event.kind !== "owner-authentication-confirmed" && event.kind !== "owner-decision") ||
        events.has(event.kind)) {
      return gap();
    }
    events.set(event.kind, event.order);
    orders.add(event.order);
  }
  const accepted = events.get("pushed-request-accepted");
  const owner = events.get("owner-authentication-confirmed");
  const decision = events.get("owner-decision");
  if (accepted === undefined || owner === undefined || decision === undefined || owner < accepted) {
    return gap();
  }
  const source = "Independent ordinary pushed-consent capture";
  if (!(accepted < owner && owner < decision)) {
    const detail = "The same pushed transaction did not preserve the separate owner-authentication step before the owner decision.";
    return { outcome: "fail", detail, evidence: [{ source, observation: detail }] };
  }
  return {
    outcome: "pass",
    evidence: [
      { source, observation: "The ordinary pushed request was accepted." },
      { source, observation: "Separate owner authentication was confirmed for that transaction." },
      { source, observation: "The same transaction then reached an owner decision." },
    ],
  };
}

const OBSERVATION_ORIGINS = {
  "pushed-request-accepted": "par-acceptance",
  "owner-authentication-confirmed": "owner-authentication",
  "owner-decision": "owner-resolution",
} as const satisfies Record<EventKind, string>;

export interface OrdinaryPushedConsentJoinSubject extends ConsentSubject {
  readonly logicalScopeDigest: string;
  /** Independently pinned capture and shared observation sequence; not an authorization to collect. */
  readonly captureAlias: string;
}

export interface OrdinaryPushedConsentObservation extends OrdinaryPushedConsentJoinSubject, ConsentEvent {
  readonly origin: {
    readonly role: (typeof OBSERVATION_ORIGINS)[EventKind];
    readonly alias: string;
  };
}

interface JoinedOrdinaryPushedConsentFixture extends OrdinaryPushedConsentFixture {
  readonly subject: OrdinaryPushedConsentJoinSubject;
  readonly receipt: OrdinaryPushedConsentReceipt & OrdinaryPushedConsentJoinSubject & {
    readonly events: readonly OrdinaryPushedConsentObservation[];
  };
}

const joinDigest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
const joinAlias = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u.test(value);
const hasThree = (value: unknown): boolean => Array.isArray(value) && value.length === 3;

/**
 * Join attributed, already-observed stages without making a decision. Inputs must be independently authorized;
 * shape and alias checks cannot authenticate their origin. This does not replace the archived fixture judge.
 */
export function joinOrdinaryPushedConsent(
  subject: OrdinaryPushedConsentJoinSubject | null | undefined,
  observations: readonly OrdinaryPushedConsentObservation[] | null | undefined,
): JoinedOrdinaryPushedConsentFixture | null {
  if (!subject || !observations || !hasThree(observations)) {
    return null;
  }
  const { releaseDigest, transactionAlias, logicalScopeDigest, captureAlias } = subject;
  if (!joinDigest(releaseDigest) || !joinDigest(logicalScopeDigest) || !joinAlias(transactionAlias) || !joinAlias(captureAlias)) {
    return null;
  }

  const pin = { releaseDigest, transactionAlias, logicalScopeDigest, captureAlias };
  const stages = new Map<EventKind, OrdinaryPushedConsentObservation>();
  const observers = new Set<string>();
  for (const observed of observations) {
    if (!observed || observed.releaseDigest !== releaseDigest || observed.transactionAlias !== transactionAlias ||
        observed.logicalScopeDigest !== logicalScopeDigest || observed.captureAlias !== captureAlias ||
        !Object.hasOwn(OBSERVATION_ORIGINS, observed.kind) || stages.has(observed.kind) ||
        observed.origin?.role !== OBSERVATION_ORIGINS[observed.kind] || !joinAlias(observed.origin.alias) ||
        observers.has(observed.origin.alias) || !Number.isSafeInteger(observed.order) || observed.order < 0) {
      return null;
    }
    const { kind, order, origin: { alias, role } } = observed;
    stages.set(kind, { ...pin, kind, order, origin: { alias, role } });
    observers.add(alias);
  }

  const accepted = stages.get("pushed-request-accepted");
  const authenticated = stages.get("owner-authentication-confirmed");
  const resolved = stages.get("owner-decision");
  if (!accepted || !authenticated || !resolved || !(accepted.order < authenticated.order && authenticated.order < resolved.order)) {
    return null;
  }
  return {
    subject: pin,
    receipt: { ...pin, provenance: "independent-authorized-pushed-capture", complete: true, events: [accepted, authenticated, resolved] },
  };
}
