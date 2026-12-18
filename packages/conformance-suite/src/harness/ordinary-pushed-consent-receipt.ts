// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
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

/** Registered evidence labels only; no URL, owner data or protocol payload belongs in this receipt. */
export type ConsentEntryBinding = "interactive" | "pushed" | "noninteractive";

export interface PassiveConsentEntry {
  readonly entryAlias: string;
  readonly routedFormAlias: string;
  readonly binding: ConsentEntryBinding;
  readonly support: "supported" | "explicitly-unsupported";
}

interface ConsentInventoryContent {
  readonly releaseDigest: string;
  readonly logicalScopeDigest: string;
  readonly entries: readonly PassiveConsentEntry[];
}

export interface PassiveConsentEntryInventory extends ConsentInventoryContent {
  readonly provenance: "independent-authorization-entry-inventory";
  readonly complete: boolean;
  readonly observerAlias: string;
}

export interface OrdinaryPushedBoundaryPin extends OrdinaryPushedConsentJoinSubject {
  /** Supplied by the authorized same-release catalogue reader, not derived from the candidate capture. */
  readonly inventoryDigest: string;
  readonly inventoryObserverAlias: string;
  readonly entryAlias: string;
  readonly routedFormAlias: string;
}

const BOUNDARY_STAGES = {
  "deferred-protected-validation": { role: "public-validation-observer", actorContext: "client-before-owner-review" },
  "authenticated-protected-validation": { role: "authenticated-validation-observer", actorContext: "authenticated-owner-review" },
  "first-owner-eligibility-resolution": { role: "eligibility-boundary-observer", actorContext: "authenticated-owner-review" },
} as const;

type BoundaryStageKind = keyof typeof BOUNDARY_STAGES;

export interface PassivePushedBoundaryObservation extends OrdinaryPushedConsentJoinSubject {
  readonly entryAlias: string;
  readonly routedFormAlias: string;
  readonly kind: BoundaryStageKind;
  readonly actorContext: (typeof BOUNDARY_STAGES)[BoundaryStageKind]["actorContext"];
  readonly order: number;
  readonly origin: {
    readonly alias: string;
    readonly role: (typeof BOUNDARY_STAGES)[BoundaryStageKind]["role"];
  };
}

export interface PassivePushedBoundaryCapture {
  readonly provenance: "independent-authorization-boundary-sequence";
  /** The separately attributed sequence covers defer, authenticated validation and the first resolution. */
  readonly complete: boolean;
  readonly stages: readonly OrdinaryPushedConsentObservation[];
  readonly boundary: readonly PassivePushedBoundaryObservation[];
}

type BoundaryAdmission =
  | {
      readonly status: "ready-for-authorized-assessment";
      readonly coverage: "one-ordinary-pushed-entry";
      readonly otherSupportedEntryCount: number;
      readonly explicitlyUnsupportedEntryCount: number;
      readonly order: {
        readonly deferred: number;
        readonly pushedAcceptance: number;
        readonly ownerAuthentication: number;
        readonly authenticatedValidation: number;
        readonly firstOwnerEligibility: number;
        readonly ownerDecision: number;
      };
    }
  | {
      readonly status: "not-run";
      readonly reason: "missing-pin" | "unbound-inventory" | "uncatalogued-pushed-entry" |
        "unbound-ordinary-stages" | "unbound-boundary" | "sequence-not-established";
    };

const entryKey = (entry: Pick<PassiveConsentEntry, "entryAlias" | "routedFormAlias">) =>
  JSON.stringify([entry.entryAlias, entry.routedFormAlias]);

/** Canonical fingerprint of the redacted inventory, not proof that its producer observed the complete release. */
export function fingerprintConsentEntryInventory(inventory: ConsentInventoryContent | null | undefined): string | null {
  if (!inventory || !joinDigest(inventory.releaseDigest) || !joinDigest(inventory.logicalScopeDigest) ||
      !Array.isArray(inventory.entries) || inventory.entries.length < 3 || inventory.entries.length > 48) {
    return null;
  }
  const seen = new Set<string>();
  const forms = new Set<ConsentEntryBinding>();
  const rows: [string, string, ConsentEntryBinding, PassiveConsentEntry["support"]][] = [];
  for (const entry of inventory.entries) {
    if (!entry || !joinAlias(entry.entryAlias) || !joinAlias(entry.routedFormAlias) ||
        (entry.binding !== "interactive" && entry.binding !== "pushed" && entry.binding !== "noninteractive") ||
        (entry.support !== "supported" && entry.support !== "explicitly-unsupported")) {
      return null;
    }
    const key = entryKey(entry);
    if (seen.has(key)) return null;
    seen.add(key);
    forms.add(entry.binding);
    rows.push([entry.entryAlias, entry.routedFormAlias, entry.binding, entry.support]);
  }
  // An uncatalogued form must not be mistaken for one explicitly shown unsupported.
  if (forms.size !== 3) return null;
  rows.sort((a, b) => {
    const left = JSON.stringify(a);
    const right = JSON.stringify(b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  return createHash("sha256")
    .update(JSON.stringify(["pdpp-authorization-entry-inventory/v1", inventory.releaseDigest, inventory.logicalScopeDigest, rows]))
    .digest("hex");
}

const isBoundaryStage = (kind: unknown): kind is BoundaryStageKind =>
  typeof kind === "string" && Object.hasOwn(BOUNDARY_STAGES, kind);

/**
 * Compose already-attributed, authorized observations. This check cannot authenticate an observer
 * or infer a missing observation from a label, and does not issue a rule verdict or attest any
 * other supported entry. The existing three-stage judge remains independent.
 * An incomplete admission is not authority to suppress a separately captured adverse result.
 */
export function recordPassivePushedBoundary(
  pin: OrdinaryPushedBoundaryPin | null | undefined,
  inventory: PassiveConsentEntryInventory | null | undefined,
  capture: PassivePushedBoundaryCapture | null | undefined,
): BoundaryAdmission {
  if (!pin || !joinDigest(pin.releaseDigest) || !joinDigest(pin.logicalScopeDigest) || !joinDigest(pin.inventoryDigest) ||
      !joinAlias(pin.captureAlias) || !joinAlias(pin.transactionAlias) || !joinAlias(pin.inventoryObserverAlias) ||
      !joinAlias(pin.entryAlias) || !joinAlias(pin.routedFormAlias)) {
    return { status: "not-run", reason: "missing-pin" };
  }
  if (inventory?.provenance !== "independent-authorization-entry-inventory" || inventory.complete !== true ||
      inventory.releaseDigest !== pin.releaseDigest || inventory.logicalScopeDigest !== pin.logicalScopeDigest ||
      inventory.observerAlias !== pin.inventoryObserverAlias || fingerprintConsentEntryInventory(inventory) !== pin.inventoryDigest) {
    return { status: "not-run", reason: "unbound-inventory" };
  }
  const selected = inventory.entries.find((entry) => entryKey(entry) === entryKey(pin));
  if (selected?.binding !== "pushed" || selected.support !== "supported") {
    return { status: "not-run", reason: "uncatalogued-pushed-entry" };
  }
  if (capture?.provenance !== "independent-authorization-boundary-sequence" || capture.complete !== true) {
    return { status: "not-run", reason: "unbound-boundary" };
  }
  const joint = joinOrdinaryPushedConsent(pin, capture.stages);
  if (!joint) return { status: "not-run", reason: "unbound-ordinary-stages" };
  if (!hasThree(capture.boundary)) return { status: "not-run", reason: "unbound-boundary" };
  const [accepted, owner, decision] = joint.receipt.events;
  if (!accepted || !owner || !decision) return { status: "not-run", reason: "unbound-ordinary-stages" };
  const observers = new Set(capture.stages.map(({ origin }) => origin.alias));
  if (observers.has(inventory.observerAlias)) return { status: "not-run", reason: "unbound-inventory" };
  observers.add(inventory.observerAlias);
  const orders = new Set(joint.receipt.events.map(({ order }) => order));
  const observed = new Map<BoundaryStageKind, number>();
  for (const observation of capture.boundary) {
    if (!observation || !isBoundaryStage(observation.kind) || observed.has(observation.kind) ||
        observation.releaseDigest !== pin.releaseDigest || observation.logicalScopeDigest !== pin.logicalScopeDigest ||
        observation.captureAlias !== pin.captureAlias || observation.transactionAlias !== pin.transactionAlias ||
        observation.entryAlias !== pin.entryAlias || observation.routedFormAlias !== pin.routedFormAlias ||
        observation.actorContext !== BOUNDARY_STAGES[observation.kind].actorContext ||
        observation.origin?.role !== BOUNDARY_STAGES[observation.kind].role ||
        !joinAlias(observation.origin.alias) || observers.has(observation.origin.alias) ||
        !Number.isSafeInteger(observation.order) || observation.order < 0 || orders.has(observation.order)) {
      return { status: "not-run", reason: "unbound-boundary" };
    }
    observers.add(observation.origin.alias);
    orders.add(observation.order);
    observed.set(observation.kind, observation.order);
  }
  const deferred = observed.get("deferred-protected-validation");
  const performed = observed.get("authenticated-protected-validation");
  const first = observed.get("first-owner-eligibility-resolution");
  if (deferred === undefined || performed === undefined || first === undefined ||
      !(deferred < owner.order && owner.order < performed && performed < decision.order &&
        owner.order < first && first < decision.order)) {
    return { status: "not-run", reason: "sequence-not-established" };
  }
  return {
    status: "ready-for-authorized-assessment",
    coverage: "one-ordinary-pushed-entry",
    otherSupportedEntryCount: inventory.entries.filter((entry) => entry.support === "supported").length - 1,
    explicitlyUnsupportedEntryCount: inventory.entries.filter((entry) => entry.support === "explicitly-unsupported").length,
    order: {
      deferred,
      pushedAcceptance: accepted.order,
      ownerAuthentication: owner.order,
      authenticatedValidation: performed,
      firstOwnerEligibility: first,
      ownerDecision: decision.order,
    },
  };
}
