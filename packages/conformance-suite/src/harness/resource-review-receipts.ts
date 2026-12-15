// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
// biome-ignore-all lint/suspicious/noUnnecessaryConditions: a receipt is runtime data from an adapter, so its members are checked even where the type says they exist.

import type { AssertionOutcome } from "../report/result.ts";
import type { OwnerRemovalReceipt } from "./collection-removal-receipts.ts";
import type { BlobRangeReceipt, SeparatedSignedBlobDeadlineReceipt } from "./captured-blob-delivery.ts";
import type { EvidenceProjectionReceipt } from "./evidence-projection-receipt.ts";
import type { FieldLookupCapture } from "./field-lookup-trace.ts";
import type { LookupOrderCapture } from "./first-resource-lookup.ts";
import type { LookupWireReceipt } from "./lookup-order-wire.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { isUndecidedOutcome, reason } from "../report/verdict.ts";
import type { ResourceReadProvenance } from "./resource-read-provenance.ts";
import type { CaseVerdict } from "./runner.ts";
import type { SessionComparisonReceipt } from "./session-comparison-receipt.ts";
import type { ReleaseContractReceipt } from "./release-contract-receipt.ts";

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

export interface SignedLinkTimingReceipt {
  readonly provenance: ReviewProvenance;
  readonly delivery: "direct" | "redirect";
  /** Absolute Unix seconds from the independently observed fixture clock. Null is observed absence. */
  readonly sentAt: number | null;
  readonly cacheExpiresAt: number | null;
  readonly linkExpiresAt: number | null;
  readonly tokenExpiresAt: number | null;
  readonly grantExpiresAt: number | null;
  /** True only after the independent delayed-response control decided on this product build. */
  readonly delayedControlVerified?: boolean;
}

/** Judge only the selected scalar bound. A direct response or an unobserved clock is not a passing redirect. */
export function judgeSignedLinkTiming(
  kind: SignedLinkBound,
  sample: SignedLinkTimingReceipt | undefined
): ReceiptOutcome {
  const missing = () =>
    gap(sample, "signedLinkExpiry", "signed-link-timing", "Independent redirect expiry and the selected bound on one clock");
  if (sample?.provenance !== "independent-authorized-capture" || sample.delivery !== "redirect") {
    return missing();
  }
  const { sentAt, cacheExpiresAt, linkExpiresAt, tokenExpiresAt, grantExpiresAt } = sample;
  if (!epoch(linkExpiresAt) || [sentAt, cacheExpiresAt, tokenExpiresAt, grantExpiresAt].some(
    (value) => value !== null && !epoch(value)
  )) {
    return missing();
  }
  if (kind === "introspection" && (cacheExpiresAt !== null || sample.delayedControlVerified !== true)) {
    return missing();
  }
  const deadlines = {
    cache: cacheExpiresAt,
    introspection: epoch(sentAt) ? sentAt + 60 : null,
    token: tokenExpiresAt,
    grant: grantExpiresAt,
  };
  const bound = deadlines[kind];
  if (!epoch(bound)) {
    return missing();
  }
  return observed(linkExpiresAt <= bound, `Signed link expiry was ${linkExpiresAt}; the independently observed ${kind} bound was ${bound} (Unix seconds).`);
}

export interface SignedLinkExpiryReceipt {
  readonly atDeadline: CapturedStorageLeg;
  /** The same exercised link and known bytes, observed before and at/after the earliest bound. */
  readonly before: CapturedStorageLeg;
  /** Independent scalar timing, when captured. */
  readonly timing?: SignedLinkTimingReceipt;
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

export interface MetadataRevisionReceipt {
  /** Canonical fingerprints of the frozen projection only, excluding permitted freshness/availability. */
  readonly before: { readonly status: number; readonly fingerprint: string };
  readonly newGrantControl: { readonly status: number; readonly fingerprint: string };
  readonly provenance: ReviewProvenance;
  readonly sameGrantAfter: { readonly status: number; readonly fingerprint: string };
}

export interface ResourceReviewReceipts {
  readonly freshness?: ScopedFreshnessReceipt;
  readonly sessionComparison?: Readonly<Partial<Record<SessionComparisonReceipt["actor"], SessionComparisonReceipt>>>;
  readonly metadataRevision?: MetadataRevisionReceipt;
  readonly readProvenance?: ResourceReadProvenance;
  readonly evidenceProjection?: readonly EvidenceProjectionReceipt[];
  readonly fieldLookupOrder?: FieldLookupCapture;
  readonly firstLookupOrder?: LookupOrderCapture;
  /** What the suite saw on the wire of one record read; the internal order is not part of it. */
  readonly lookupWire?: LookupWireReceipt;
  readonly contractInventory?: ReleaseContractReceipt;
  readonly signedLinkExpiry?: Partial<Readonly<Record<SignedLinkBound, SignedLinkExpiryReceipt>>>;
  readonly ownerRemoval?: OwnerRemovalReceipt;
  readonly blobRange?: BlobRangeReceipt;
  readonly separatedSignedBlobDeadline?: SeparatedSignedBlobDeadlineReceipt;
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
  if (receipt.outcome === "fail" || (receipt.outcome === "pass" && isUndecidedOutcome(existing))) {
    return receipt;
  }
  return existing;
}

/** Preserve the outward case verdict and attach only the independently attributed record decision. */
export function withReferenceReviewReceipt(
  record: "4.11-2" | "4.11-7",
  outward: CaseVerdict,
  receipt?: AssertionOutcome
): CaseVerdict {
  const { byRecord, ...aggregate } = outward;
  if (byRecord?.[record]) return outward;
  if (aggregate.outcome !== "pass") {
    return { ...outward, byRecord: { ...byRecord, [record]: aggregate } };
  }
  const evidence = aggregate.evidence;
  if (!evidence?.some(({ appended, response }) => !appended && response.status === 200)) {
    const reasonMissing = reason.fixture("captured-reference-read", "A successful reference read captured by the deciding case.");
    return { ...outward, byRecord: { ...byRecord, [record]: { outcome: "not-run", reason: reasonMissing } } };
  }
  if (receipt?.outcome === "pass" || receipt?.outcome === "fail") {
    const own = receipt.outcome === "pass"
      ? { outcome: "pass" as const, evidence }
      : { outcome: "fail" as const, detail: receipt.detail, evidence };
    return { ...outward, byRecord: { ...byRecord, [record]: own } };
  }
  const member = record === "4.11-7" ? "reference" : "ownerScope";
  const detail = receipt?.outcome === "not-run" ? receipt.reason.text :
    record === "4.11-7" ? "Independent retention readback of the matched redacted page." :
      "Matched observations of all four owner scope dimensions and the independent no-client-grant decision.";
  return { ...outward, byRecord: { ...byRecord,
    [record]: { outcome: "not-run", reason: reason.input("statement-list", "reviewReceipts.readProvenance." + member + ": " + detail),
      observedPass: true, evidence },
  } };
}
