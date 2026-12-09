// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
// biome-ignore-all lint/suspicious/noUnnecessaryConditions: a receipt is runtime data from an adapter, so its members are checked even where the type says they exist.

import type { AssertionOutcome } from "../report/result.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { reason } from "../report/verdict.ts";
import { isUndecided } from "./runner.ts";

/**
 * Already captured, scoped observations from an independently instrumented adapter.
 * There is deliberately no callback, target, header, token, cursor, or response body in this interface.
 * The adapter correlates the legs against its authorized fixture before supplying a receipt.
 * Clock values are Unix seconds and must originate from the same independent clock.
 */
export type ReviewProvenance = "independent-authorized-capture";
export type SignedLinkBound = "cache" | "introspection" | "token" | "grant";

interface CapturedStorageLeg {
  readonly at: number;
  readonly matchesKnownBytes: boolean;
  readonly status: number;
}

export interface SignedLinkExpiryReceipt {
  readonly atDeadline: CapturedStorageLeg;
  /** The same exercised link and known bytes, observed before and at/after the earliest bound. */
  readonly before: CapturedStorageLeg;
  /** Null explicitly means that bound was absent. Introspection is send time plus the Core allowance. */
  readonly deadlines: Readonly<Record<SignedLinkBound, number | null>>;
  /** A distinct valid link for the same bytes and authority, observed no earlier than the bound. */
  readonly fresh: CapturedStorageLeg;
  readonly provenance: ReviewProvenance;
}

interface CapturedFreshness {
  readonly at: number;
  readonly reported: number | null;
  readonly status: number;
}

export interface ScopedFreshnessReceipt {
  readonly afterClose: CapturedFreshness;
  readonly granularitySeconds: number;
  readonly laterSuccessAt: number;
  /** Independently observed committed successes within the same grant's authorized scope. */
  readonly olderSuccessAt: number;
  /** A separately recorded success outside this grant while the later interval is still open. */
  readonly outside?: {
    readonly successAt: number;
    readonly after: CapturedFreshness;
  };
  readonly provenance: ReviewProvenance;
  /** The same grant's reported freshness before and after the later interval ended. */
  readonly whileOpen: CapturedFreshness;
}

export interface PreLookupReceipt {
  /** Instrumentation detected a lookup in a separate, ordinary authorized positive control. */
  readonly control: { readonly status: number; readonly lookupCount: number };
  readonly provenance: ReviewProvenance;
  /** Existing capture of the deciding request; no URI, filter, tenant, or payload travels in a receipt. */
  readonly rejection: {
    readonly status: number;
    readonly code?: "invalid_request" | "other";
    readonly lookupCount: number;
  };
}

export interface MetadataRevisionReceipt {
  /** Canonical fingerprints of the frozen projection only, excluding permitted freshness/availability. */
  readonly before: { readonly status: number; readonly fingerprint: string };
  readonly newGrantControl: { readonly status: number; readonly fingerprint: string };
  readonly provenance: ReviewProvenance;
  readonly sameGrantAfter: { readonly status: number; readonly fingerprint: string };
}

export interface ResourceReviewReceipts {
  readonly freshness?: ScopedFreshnessReceipt;
  readonly metadataRevision?: MetadataRevisionReceipt;
  readonly preLookup?: PreLookupReceipt;
  readonly signedLinkExpiry?: Partial<Readonly<Record<SignedLinkBound, SignedLinkExpiryReceipt>>>;
}

function epoch(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export type ReceiptOutcome =
  | Extract<AssertionOutcome, { outcome: "pass" | "fail" }>
  | { readonly outcome: "not-run"; readonly reason: Reason<NeedCode> };

/**
 * A receipt the adapter did not supply is a missing `reviewReceipts.<member>` control. A receipt that came but does
 * not decide (a wrong provenance, a missing leg, an unusable value) is an input the maker has to correct.
 */
function gap(receipt: unknown, member: string, receiptName: string, need: string): ReceiptOutcome {
  return {
    outcome: "not-run",
    reason:
      receipt === undefined
        ? reason.control(`reviewReceipts.${member}`, need)
        : reason.input(`${receiptName}-receipt`, need),
  };
}

const source = "Independently instrumented, authorized adapter receipt";

function observed(passes: boolean, statement: string): ReceiptOutcome {
  const evidence = [{ source, observation: statement }] as const;
  return passes ? { outcome: "pass", evidence } : { outcome: "fail", detail: statement, evidence };
}

function serves(leg: CapturedStorageLeg | undefined): boolean {
  return leg?.status === 200 && leg.matchesKnownBytes === true;
}

/** Core 2376: the link cannot serve the known bytes from the earliest applicable deadline onward. */
export function judgeSignedLinkExpiry(
  bound: SignedLinkBound,
  receipt: SignedLinkExpiryReceipt | undefined
): ReceiptOutcome {
  const noControl = "Correlated pre-deadline, deadline, and fresh-control observations for the same synthetic blob";
  const missing = () => gap(receipt, "signedLinkExpiry", "signed-link-expiry", noControl);
  if (receipt?.provenance !== "independent-authorized-capture") {
    return missing();
  }
  const { deadlines, before, atDeadline, fresh } = receipt;
  if (!deadlines || (deadlines.cache === null) === (deadlines.introspection === null)) {
    return missing();
  }
  const values = [deadlines.cache, deadlines.introspection, deadlines.token, deadlines.grant];
  if (values.some((value) => value !== null && !epoch(value))) {
    return missing();
  }
  const deadline = deadlines[bound];
  if (!epoch(deadline) || deadline !== Math.min(...values.filter(epoch))) {
    return missing();
  }
  if (
    !epoch(before?.at) ||
    before.at >= deadline ||
    !serves(before) ||
    !epoch(atDeadline?.at) ||
    atDeadline.at < deadline
  ) {
    return missing();
  }
  if (serves(atDeadline)) {
    return observed(false, "The original link still served the known bytes after its earliest applicable deadline.");
  }
  // A throttled, timed-out, server-error, or Core-permitted gone reply proves no refusal.
  if (![401, 403, 404].includes(atDeadline.status) || atDeadline.matchesKnownBytes !== false) {
    return missing();
  }
  if (!epoch(fresh?.at) || fresh.at < atDeadline.at || !serves(fresh)) {
    return missing();
  }
  return observed(
    true,
    "The old link refused after the binding deadline while a distinct valid control served the known bytes."
  );
}

function readFreshness(observation: CapturedFreshness | undefined): observation is CapturedFreshness {
  return (
    observation?.status === 200 &&
    epoch(observation.at) &&
    (observation.reported === null || epoch(observation.reported))
  );
}

/** Core 2187 and 2195: each record is judged on its own independently timed, grant-matched observations. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the two records read one receipt in the same ordered interval checks.
export function judgeScopedFreshness(receipt: ScopedFreshnessReceipt | undefined): {
  readonly "8.L2187a": AssertionOutcome;
  readonly "8.L2195d": AssertionOutcome;
} {
  let outside: AssertionOutcome = gap(
    receipt,
    "freshness",
    "scoped-freshness",
    "Observation of 8.L2187a: a grant-matched freshness observation before and after an independently timed out-of-scope success"
  );
  let closedInterval: AssertionOutcome = gap(
    receipt,
    "freshness",
    "scoped-freshness",
    "Observation of 8.L2195d: independently captured in-scope successes and freshness on both sides of the later interval end"
  );
  if (receipt?.provenance === "independent-authorized-capture") {
    const { granularitySeconds: step, olderSuccessAt, laterSuccessAt, whileOpen, afterClose } = receipt;
    if (epoch(step) && step >= 3600 && epoch(olderSuccessAt) && epoch(laterSuccessAt)) {
      const olderStart = Math.floor(olderSuccessAt / step) * step;
      const laterStart = Math.floor(laterSuccessAt / step) * step;
      const laterEnd = laterStart + step;
      if (olderStart < laterStart && epoch(laterEnd)) {
        const open = readFreshness(whileOpen) && whileOpen.at >= laterSuccessAt && whileOpen.at < laterEnd;
        const closed = readFreshness(afterClose) && afterClose.at >= laterEnd;
        if (open && whileOpen.reported !== olderStart) {
          closedInterval = observed(
            false,
            "While the later interval was open, freshness did not report the older completed interval."
          );
        } else if (closed && afterClose.reported !== laterStart) {
          closedInterval = observed(false, "After the later interval ended, freshness did not report its start.");
        } else if (open && closed) {
          closedInterval = observed(
            true,
            "Freshness kept the older completed interval until the later interval ended."
          );
        }
        const extra = receipt.outside;
        if (
          open &&
          extra &&
          epoch(extra.successAt) &&
          extra.successAt > whileOpen.at &&
          readFreshness(extra.after) &&
          extra.after.at >= extra.successAt &&
          extra.after.at < laterEnd
        ) {
          outside =
            extra.after.reported === whileOpen.reported
              ? observed(
                  true,
                  "An independently observed out-of-scope success left the same grant's freshness unchanged."
                )
              : observed(
                  false,
                  "An out-of-scope success moved freshness for the same grant before any new in-scope interval ended."
                );
        }
      }
    }
  }
  return { "8.L2187a": outside, "8.L2195d": closedInterval };
}

/** Core 2234: consuming a passive trace must never construct the input that produced it. */
export function judgePreLookup(receipt: PreLookupReceipt | undefined): AssertionOutcome {
  const need =
    "Observation of 8.L2234a: a correlated early-rejection trace plus a separate authorized read showing the lookup recorder works";
  const missing = () => gap(receipt, "preLookup", "pre-lookup", need);
  if (receipt?.provenance !== "independent-authorized-capture") {
    return missing();
  }
  const { control, rejection } = receipt;
  if (
    control?.status !== 200 ||
    !epoch(control.lookupCount) ||
    control.lookupCount < 1 ||
    !rejection ||
    !epoch(rejection.lookupCount)
  ) {
    return missing();
  }
  if (rejection.status === 200) {
    return observed(false, "The deciding response accepted a client filter instead of rejecting it.");
  }
  if (rejection.status !== 400 || rejection.code === undefined) {
    return missing();
  }
  if (rejection.lookupCount > 0) {
    return observed(false, "The rejection trace consulted current serving metadata before refusing.");
  }
  if (rejection.code !== "invalid_request") {
    return observed(false, "The decoded rejection did not report invalid_request.");
  }
  return observed(true, "The deciding invalid_request rejection occurred before any current serving-metadata lookup.");
}

const fingerprint = /^[a-f0-9]{64}$/u;

/** Core 2110: an old grant must keep its metadata projection even when a new grant sees the changed declaration. */
export function judgeMetadataRevision(receipt: MetadataRevisionReceipt | undefined): AssertionOutcome {
  const need =
    "Independent frozen-projection fingerprints before and after a declaration change, with a distinct new-grant control";
  const missing = () => gap(receipt, "metadataRevision", "metadata-revision", need);
  if (receipt?.provenance !== "independent-authorized-capture") {
    return missing();
  }
  const { before, sameGrantAfter, newGrantControl } = receipt;
  if (
    [before, sameGrantAfter, newGrantControl].some(
      (leg) => leg?.status !== 200 || typeof leg.fingerprint !== "string" || !fingerprint.test(leg.fingerprint)
    ) ||
    before.fingerprint === newGrantControl.fingerprint
  ) {
    return missing();
  }
  return sameGrantAfter.fingerprint === before.fingerprint
    ? observed(
        true,
        "An independently confirmed declaration change left the existing grant's frozen projection unchanged."
      )
    : observed(false, "The existing grant's frozen projection changed after the declaration changed.");
}

/** Supplement a gap but never discard an already observed violation. */
export function withReviewReceipt(existing: AssertionOutcome, receipt: AssertionOutcome): AssertionOutcome {
  if (existing.outcome === "fail" || existing.outcome === "not-applicable") {
    return existing;
  }
  if (receipt.outcome === "fail" || (receipt.outcome === "pass" && isUndecided(existing))) {
    return receipt;
  }
  return existing;
}
