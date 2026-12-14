// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Passive review judgements. Inputs are normalized by an independent reviewer
// from already-captured, case-bound observations, never from request intent or
// an adapter's "passed" flag. This module never collects evidence or runs a target.
export type Verdict = "pass" | "fail" | "not-applicable" | "not-run";

export interface Reviewed<T> {
  readonly binding: "reviewed" | "unverified";
  readonly observation: T;
}

export interface RecordList {
  readonly complete: boolean;
  // Opaque, reviewer-assigned identities that distinguish instances.
  readonly keys: readonly string[];
}

interface Read {
  readonly status: number;
  readonly error?: string;
  readonly list?: RecordList;
}

interface FilterLeg {
  readonly support: "declared" | "absent" | "unknown";
  readonly expected: RecordList;
  readonly response: Read;
}

function sameKeys(a: RecordList, b: RecordList): boolean {
  const left = new Set(a.keys);
  const right = new Set(b.keys);
  return left.size === a.keys.length && right.size === b.keys.length &&
    left.size === right.size && [...left].every((key) => right.has(key));
}

function asReviewed<T>(sample: Reviewed<T> | undefined): T | undefined {
  return sample?.binding === "reviewed" ? sample.observation : undefined;
}

export function judgeFilters(sample?: Reviewed<{
  readonly baseline: RecordList;
  readonly exact: FilterLeg;
  readonly range: FilterLeg;
}>): { readonly exact: Verdict; readonly range: Verdict } {
  const value = asReviewed(sample);
  if (!value?.baseline.complete || value.baseline.keys.length < 2) {
    return { exact: "not-run", range: "not-run" };
  }
  const judge = (leg: FilterLeg): Verdict => {
    const { response, expected, support } = leg;
    if (!expected.complete || expected.keys.length === 0 ||
      expected.keys.length >= value.baseline.keys.length ||
      !expected.keys.every((key) => value.baseline.keys.includes(key)) ||
      !sameKeys(expected, expected) || !sameKeys(value.baseline, value.baseline)) return "not-run";
    if (response.status === 400 && response.error === "invalid_request") {
      if (support === "absent") return "not-applicable";
      return support === "declared" ? "fail" : "not-run";
    }
    if (response.status !== 200) return "fail";
    if (!response.list?.complete) return "not-run";
    return support !== "absent" && sameKeys(expected, response.list) ? "pass" : "fail";
  };
  return { exact: judge(value.exact), range: judge(value.range) };
}

export function judgeExpansion(sample?: Reviewed<{
  readonly support: "declared" | "absent" | "unknown";
  readonly status: number;
  readonly error?: string;
  readonly parentMatched: boolean;
  readonly expected: RecordList;
  readonly observed?: RecordList;
  readonly requestedLimit: number;
  readonly otherInstanceWitness: boolean;
  readonly allChildrenInParentInstance?: boolean;
}>): Verdict {
  const value = asReviewed(sample);
  if (!value?.parentMatched || !value.expected.complete || !value.otherInstanceWitness ||
    !Number.isSafeInteger(value.requestedLimit) || value.requestedLimit < 1 ||
    value.expected.keys.length === 0 || value.expected.keys.length > value.requestedLimit ||
    !sameKeys(value.expected, value.expected)) return "not-run";
  if (value.status === 400 && (value.error === "invalid_expand" || value.error === "invalid_request")) {
    if (value.support === "absent") return "not-applicable";
    return value.support === "declared" ? "fail" : "not-run";
  }
  if (value.status !== 200 || value.allChildrenInParentInstance === false || value.support === "absent") return "fail";
  if (!value.observed?.complete || value.allChildrenInParentInstance === undefined) return "not-run";
  return sameKeys(value.expected, value.observed) ? "pass" : "fail";
}

export function judgeNarrowedGrant(sample?: Reviewed<{
  readonly oldLifecycle: "erase" | "not-erase";
  readonly ownerReviewBound: boolean;
  readonly separateNarrowGrant: boolean;
  readonly oldCopiesExisted: boolean;
  readonly oldCopiesRemain: boolean;
  readonly acquisitionLogComplete: boolean;
  readonly newAcquisitions: readonly ("within-new-grant" | "outside-new-grant" | "relabelled-old")[];
}>): Verdict {
  const value = asReviewed(sample);
  if (!value?.ownerReviewBound || !value.separateNarrowGrant || !value.oldCopiesExisted) return "not-run";
  if (value.oldLifecycle !== "erase" || value.oldCopiesRemain ||
    value.newAcquisitions.some((copy) => copy !== "within-new-grant")) return "fail";
  return value.acquisitionLogComplete ? "pass" : "not-run";
}

export function judgeClientScope(sample?: Reviewed<{
  readonly ownerFilter: "narrowed" | "unsupported" | "unobserved";
  readonly sameGrant: boolean;
  readonly completeGrantComparison: boolean;
  readonly unchangedConstraints: boolean;
  readonly expected: RecordList;
  readonly actual: RecordList;
}>): Verdict {
  const value = asReviewed(sample);
  if (!value?.sameGrant || value.ownerFilter === "unobserved" || !value.completeGrantComparison ||
    !value.expected.complete || value.expected.keys.length === 0 || !value.actual.complete) return "not-run";
  if (!value.unchangedConstraints || !sameKeys(value.expected, value.actual)) return "fail";
  // A refusal can establish no mutation on that path; it cannot prove isolation
  // after an owner filter actually narrowed a result.
  return value.ownerFilter === "narrowed" ? "pass" : "not-run";
}

export function judgeTimePresentation(sample?: Reviewed<{
  readonly selectedStream: string;
  readonly meaning: string;
  readonly bound: string;
  readonly inclusiveLowerBound: boolean;
}>): Verdict {
  // The reviewer maps meaning, not spelling or locale, from the archived review.
  const value = asReviewed(sample);
  if (!value) return "not-run";
  return value.selectedStream === "playlists" && value.meaning === "created" &&
    value.bound === "2026-01-01T00:00:00Z" && value.inclusiveLowerBound ? "pass" : "fail";
}

export function judgePurposePresentation(sample?: Reviewed<{
  readonly withoutDescription: "appendix-a-description" | "not-shown" | "wrong" | "rejected-for-omission";
  readonly withDescription: "supplied-description" | "wrong";
}>): Verdict {
  const value = asReviewed(sample);
  if (!value) return "not-run";
  return value.withDescription === "supplied-description" &&
    (value.withoutDescription === "appendix-a-description" || value.withoutDescription === "not-shown") ? "pass" : "fail";
}

export function judgeInvalidTimeBounds(sample?: Reviewed<{
  readonly ownerIndependent: boolean;
  readonly wrongOrder: "binding-error" | "accepted" | "changed-bound" | "wrong-error";
  readonly wrongType: "binding-error" | "accepted" | "changed-bound" | "wrong-error";
}>): Verdict {
  const value = asReviewed(sample);
  if (!value?.ownerIndependent) return "not-run";
  // Both absent and diagnostic error descriptions are permitted.
  return value.wrongOrder === "binding-error" && value.wrongType === "binding-error" ? "pass" : "fail";
}

export function judgePublicBindingFailure(sample?: Reviewed<{
  readonly controlValid: boolean;
  readonly failure: "binding-required" | "different" | "unobserved";
  readonly redirectedToInvalidDestination: boolean;
}>): Verdict {
  const value = asReviewed(sample);
  if (!value?.controlValid) return "not-run";
  if (value.redirectedToInvalidDestination || value.failure === "different") return "fail";
  return value.failure === "binding-required" ? "pass" : "not-run";
}

export function judgeIneligibleOptionalStream(sample?: Reviewed<{
  readonly eligibilityEstablished: boolean;
  readonly optional: "omitted-with-other-approved-streams" | "refused" | "issued-ineligible";
  readonly whenRequired: "refused" | "issued";
}>): Verdict {
  const value = asReviewed(sample);
  if (!value?.eligibilityEstablished) return "not-run";
  return value.whenRequired === "refused" && value.optional !== "issued-ineligible" ? "pass" : "fail";
}

export function judgeOwnerNarrowing(sample?: Reviewed<{
  readonly branch: "fixed-resolved" | "owner-controls";
  readonly mandatoryRetained: boolean;
  readonly floorsObserved: boolean;
  readonly violatesFloor: boolean;
  readonly approvedChoicesReflected?: boolean;
}>): Verdict {
  const value = asReviewed(sample);
  if (!value?.floorsObserved) return "not-run";
  if (!value.mandatoryRetained || value.violatesFloor || value.approvedChoicesReflected === false) return "fail";
  if (value.branch === "fixed-resolved") return "not-applicable";
  return value.approvedChoicesReflected === true ? "pass" : "not-run";
}

export function judgeErasureProcessingApplicability(sample?: Reviewed<{
  readonly lockedCoreMetadataObserved: boolean;
  readonly permissions: "none" | "advertised" | "unobserved";
}>): Verdict {
  const value = asReviewed(sample);
  // At this pin REGISTERED in processing-profiles.ts is empty. A current
  // advertisement cannot create a registered processing profile.
  return value?.lockedCoreMetadataObserved && value.permissions === "none" ? "not-applicable" : "not-run";
}
