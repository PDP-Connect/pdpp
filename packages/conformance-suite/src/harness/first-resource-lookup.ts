// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionOutcome } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { judgeLookupWire, type LookupWireReceipt } from "./lookup-order-wire.ts";

export type LookupCategory =
  | "list-expand"
  | "list-expand-limit"
  | "detail-expand"
  | "detail-expand-limit"
  | "list-filter"
  | "sync-filter"
  | "detail-filter"
  | "client-detail-missing-instance"
  | "owner-detail-missing-instance";

export interface LookupOrderLeg {
  readonly category: LookupCategory;
  readonly scopeAlias: string;
  readonly refusal: {
    readonly requestAlias: string;
    readonly actor: "client" | "owner";
    readonly status: number;
    readonly code: string;
    readonly eligibleInstanceCount?: number;
  };
  readonly trace: {
    readonly requestAlias: string;
    readonly buildAlias: string;
    readonly scopeAlias: string;
    readonly phase: "metadata" | "record";
    readonly completeThroughDecision: boolean;
    readonly refusalSequence: number;
    /** Null means a complete trace recorded no lookup through the refusal decision. */
    readonly firstLookupSequence: number | null;
  };
  readonly control: {
    readonly requestAlias: string;
    readonly buildAlias: string;
    readonly fixtureAlias: string;
    readonly scopeAlias: string;
    readonly phase: "metadata" | "record";
    readonly status: number;
    readonly observedLookup: boolean;
  };
}

/**
 * An ordinary client selection that names two instances for one stream, refused before any grant exists. Core 2336 makes
 * `instance_id` required on a single-record read only "when the grant lists more than one handle", and Core 1398 says
 * multiple handles authorize fan-in "only when explicitly listed": fan-in is something a request may ask for, not something
 * every authorization server must grant. A refused selection leaves no client query context that covers two instances, so
 * the client half of the 8.13-3 condition never arises on that server. The owner half is judged on its own leg.
 */
export interface ClientFanInRefusal {
  readonly buildAlias: string;
  readonly requestAlias: string;
  /** The status and error code of the answer to the selection; an answer that is not a 4xx refusal does not count. */
  readonly status: number;
  readonly code: string;
}

export interface LookupOrderCapture {
  readonly provenance: "independent-authorized-capture";
  readonly buildAlias: string;
  readonly fixtureAlias: string;
  readonly legs: readonly LookupOrderLeg[];
  readonly clientFanInRefusal?: ClientFanInRefusal;
  /** Why the two-instance client grant could not be made when the product did not answer it with a typed refusal. */
  readonly clientFanInUnavailable?: string;
}

export const LOOKUP_GROUPS = {
  listExpansion: ["list-expand", "list-expand-limit"],
  detailExpansion: ["detail-expand", "detail-expand-limit"],
  filterOrder: ["list-filter", "sync-filter", "detail-filter"],
  clientSelector: ["client-detail-missing-instance"],
  ownerSelector: ["owner-detail-missing-instance"],
} as const satisfies Readonly<Record<string, readonly LookupCategory[]>>;

const natural = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function matchingLeg(capture: LookupOrderCapture, category: LookupCategory): LookupOrderLeg | undefined {
  const matches = capture.legs.filter((leg) => leg?.category === category);
  const [leg] = matches;
  if (matches.length !== 1 || !leg?.scopeAlias) {
    return;
  }
  const { refusal, trace } = leg;
  const instanceSelector =
    category === "client-detail-missing-instance" || category === "owner-detail-missing-instance";
  const actor = category === "owner-detail-missing-instance" ? "owner" : "client";
  const phase = instanceSelector ? "record" : "metadata";
  if (
    !refusal?.requestAlias ||
    refusal.actor !== actor ||
    refusal.status !== 400 ||
    refusal.code !== "invalid_request" ||
    (instanceSelector && (!natural(refusal.eligibleInstanceCount) || refusal.eligibleInstanceCount < 2)) ||
    trace?.requestAlias !== refusal.requestAlias ||
    trace.buildAlias !== capture.buildAlias ||
    trace.scopeAlias !== leg.scopeAlias ||
    trace.phase !== phase ||
    !natural(trace.refusalSequence) ||
    (trace.firstLookupSequence !== null && !natural(trace.firstLookupSequence))
  ) {
    return;
  }
  return leg;
}

function refusesClientFanIn(capture: LookupOrderCapture): boolean {
  const refusal = capture.clientFanInRefusal;
  return (
    refusal !== undefined &&
    refusal.buildAlias === capture.buildAlias &&
    typeof refusal.requestAlias === "string" && refusal.requestAlias.trim().length > 0 &&
    typeof refusal.code === "string" && refusal.code.trim().length > 0 &&
    Number.isInteger(refusal.status) &&
    refusal.status >= 400 &&
    refusal.status < 500
  );
}

function completeControl(leg: LookupOrderLeg, capture: LookupOrderCapture): boolean {
  const { control, trace } = leg;
  return (
    trace.completeThroughDecision === true &&
    Boolean(control?.requestAlias) &&
    control.buildAlias === capture.buildAlias &&
    control.fixtureAlias === capture.fixtureAlias &&
    control.scopeAlias === leg.scopeAlias &&
    control.phase === trace.phase &&
    control.status === 200 &&
    control.observedLookup === true
  );
}

/** Passive readback only. An outward refusal, a foreign trace, or an unexercised lookup does not decide order. */
export function judgeFirstLookupOrder(
  categories: readonly LookupCategory[],
  capture: LookupOrderCapture | undefined
): AssertionOutcome {
  const need = reason.control(
    "reviewReceipts.firstLookupOrder",
    "Each requested category needs a matched refusal, complete same-build trace, and a separate same-fixture lookup control."
  );
  if (
    categories.length === 0 ||
    capture?.provenance !== "independent-authorized-capture" ||
    !capture.buildAlias ||
    !capture.fixtureAlias ||
    !Array.isArray(capture.legs)
  ) {
    return { outcome: "not-run", reason: need };
  }
  // A client selector leg that cannot exist because the product refuses the two-handle grant it needs is not a gap.
  const waived = (category: LookupCategory) =>
    category === "client-detail-missing-instance" &&
    !capture.legs.some((leg) => leg?.category === category) &&
    refusesClientFanIn(capture);
  const required = [...new Set(categories)].filter((category) => !waived(category));
  if (required.length === 0) {
    return { outcome: "not-run", reason: need };
  }
  const seen = required.map((category) => matchingLeg(capture, category));
  // Name what is missing, so a reader sees which leg the capture lacks and not only that the capture is short.
  const lacking = required.filter((_, index) => !seen[index]);
  const complete = (leg: LookupOrderLeg | undefined): boolean => Boolean(leg) && completeControl(leg as LookupOrderLeg, capture);
  const incomplete = required.filter((_, index) => seen[index] && !complete(seen[index]));
  const needNaming = reason.control(
    "reviewReceipts.firstLookupOrder",
    `${need.text} Missing a matched leg: ${lacking.join(", ") || "none"}. Present without a complete control: ${incomplete.join(", ") || "none"}.${lacking.includes("client-detail-missing-instance") && capture.clientFanInUnavailable ? ` The two-instance client grant could not be made: ${capture.clientFanInUnavailable}` : ""}`
  );
  const requestAliases = capture.legs
    .flatMap((leg) => [leg?.refusal?.requestAlias, leg?.control?.requestAlias])
    .filter((alias) => Boolean(alias));
  const ambiguousAliases = new Set(requestAliases.filter((alias, index) => requestAliases.indexOf(alias) !== index));
  const inverted = seen.find(
    (leg) =>
      leg &&
      !ambiguousAliases.has(leg.refusal.requestAlias) &&
      leg.trace.firstLookupSequence !== null &&
      leg.trace.firstLookupSequence <= leg.trace.refusalSequence
  );
  const source = "Independent first-lookup capture";
  if (inverted) {
    const detail = `The ${inverted.category} lookup occurred at or before the refusal decision.`;
    return { outcome: "fail", detail, evidence: [{ source, observation: detail }] };
  }
  if (ambiguousAliases.size === 0 && seen.every((leg) => leg && completeControl(leg, capture))) {
    return {
      outcome: "pass",
      evidence: [
        { source, observation: "The matched traces show refusal before lookup in every requested category." },
        ...(required.length < new Set(categories).size
          ? [{ source, observation: "The client selector leg does not apply: the server refused a client selection naming two instances, so no client grant lists more than one handle." }]
          : []),
      ],
    };
  }
  return { outcome: "not-run", reason: needNaming };
}

/**
 * The same captured filter decision supplies both labels; no different case or synthetic fallback is created. What the
 * suite saw on the wire of a record read (`wire`) can add a failure the internal trace did not show, and can say that the
 * only part left is the internal order; it never passes the labels.
 */
export function reviewFirstLookupOrder(
  capture: LookupOrderCapture | undefined,
  wire?: LookupWireReceipt
): Readonly<Record<string, AssertionOutcome>> {
  const captured = judgeFirstLookupOrder(LOOKUP_GROUPS.filterOrder, capture);
  const seen = judgeLookupWire(wire);
  const remainderIsInternal = seen?.outcome === "not-run" && seen.reason.code === `input:${INPUT.statementList}`;
  const filter = seen?.outcome === "fail" || (remainderIsInternal && captured.outcome === "not-run") ? (seen as AssertionOutcome) : captured;
  return {
    "8.12-11": judgeFirstLookupOrder([...LOOKUP_GROUPS.listExpansion, ...LOOKUP_GROUPS.detailExpansion], capture),
    "8.13-3": judgeFirstLookupOrder([...LOOKUP_GROUPS.clientSelector, ...LOOKUP_GROUPS.ownerSelector], capture),
    "RS-9a-lookup-order": filter,
    "8.L2234a": filter,
  };
}
