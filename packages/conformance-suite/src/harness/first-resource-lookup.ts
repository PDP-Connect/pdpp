// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";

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

export interface LookupOrderCapture {
  readonly provenance: "independent-authorized-capture";
  readonly buildAlias: string;
  readonly fixtureAlias: string;
  readonly legs: readonly LookupOrderLeg[];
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
  const seen = [...new Set(categories)].map((category) => matchingLeg(capture, category));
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
      evidence: [{ source, observation: "The matched traces show refusal before lookup in every requested category." }],
    };
  }
  return { outcome: "not-run", reason: need };
}

/** The same captured filter decision supplies both labels; no different case or synthetic fallback is created. */
export function reviewFirstLookupOrder(
  capture: LookupOrderCapture | undefined
): Readonly<Record<string, AssertionOutcome>> {
  const filter = judgeFirstLookupOrder(LOOKUP_GROUPS.filterOrder, capture);
  return {
    "8.12-11": judgeFirstLookupOrder([...LOOKUP_GROUPS.listExpansion, ...LOOKUP_GROUPS.detailExpansion], capture),
    "8.13-3": judgeFirstLookupOrder([...LOOKUP_GROUPS.clientSelector, ...LOOKUP_GROUPS.ownerSelector], capture),
    "RS-9a-lookup-order": filter,
    "8.L2234a": filter,
  };
}
