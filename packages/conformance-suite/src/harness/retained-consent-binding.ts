// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";

type Approval = {
  readonly grantId: string;
  readonly subjectAlias: string;
  readonly revision: string;
};

type RecipientCommitments = {
  readonly purposeCode: string;
  readonly purposeDescription: string;
  readonly retention: unknown;
};

export type ResolvedRecipientTerms = RecipientCommitments & {
  readonly id: string;
  readonly version: string;
  readonly source: "request" | "recipient-standing";
};

export interface ConsentBindingReceipt extends Approval {
  readonly provenance: "independent-owner-readback";
  /** Null is observed absence: the returned consent record did not bind a floor for this stream. */
  readonly floor: { readonly stream: string; readonly requiredFields: readonly string[] } | null;
  readonly terms: ResolvedRecipientTerms | null;
}

export interface ExpectedTerms extends Approval {
  readonly provenance: "independent-authorized-input";
  readonly standingAuthorized: boolean;
  readonly terms: ResolvedRecipientTerms;
}

type Decision = "pass" | "fail" | "not-run";

function matchedGrant(receipt: ConsentBindingReceipt | null | undefined, grantId: string): receipt is ConsentBindingReceipt {
  return receipt?.provenance === "independent-owner-readback" &&
    grantId.length > 0 && receipt.grantId === grantId && (receipt.subjectAlias?.trim().length ?? 0) > 0;
}

export function judgeRetainedFloor(
  receipt: ConsentBindingReceipt | null | undefined,
  approval: { readonly grantId: string; readonly revision: string; readonly stream: string; readonly requiredFields: readonly string[] }
): Decision {
  if (!approval.revision || !matchedGrant(receipt, approval.grantId)) {
    return "not-run";
  }
  // A malformed input cannot establish what the approved declaration required.
  if (new Set(approval.requiredFields).size !== approval.requiredFields.length) {
    return "not-run";
  }
  const floor = receipt.floor;
  if (!floor || receipt.revision !== approval.revision || floor.stream !== approval.stream || !Array.isArray(floor.requiredFields)) {
    return "fail";
  }
  const fields = new Set(floor.requiredFields);
  return fields.size === floor.requiredFields.length && fields.size === approval.requiredFields.length &&
    approval.requiredFields.every((field) => fields.has(field)) ? "pass" : "fail";
}

type Floor = NonNullable<ConsentBindingReceipt["floor"]>;

type FloorObservation = {
  readonly observationId: string;
  /** Ordinal on the fixture's independent observation timeline, not a clock reading. */
  readonly ordinal: number;
};

export type DeclarationFloorReadback = FloorObservation & {
  readonly provenance: "independent-declaration-readback";
  readonly subjectAlias: string;
  readonly revision: string;
  readonly floors: readonly [Floor, Floor];
};

export type RetainedFloorReadback = FloorObservation & ConsentBindingReceipt;

function distinctFields(left: readonly string[], right: readonly string[]): boolean {
  return left.length !== right.length || left.some((field) => !right.includes(field));
}

/**
 * Compare two retained floors with the declaration independently read before approval.
 * The earlier revision makes the fixture discriminating; neither snapshot is an owner consent receipt.
 * The two owner readbacks are positional, in the order of the approved snapshot's floors.
 */
export function judgeRetainedDeclarationFloors(input: {
  readonly prior: DeclarationFloorReadback | null;
  readonly approved: DeclarationFloorReadback | null;
  readonly approval: Approval & { readonly ordinal: number };
  readonly readbacks: readonly [RetainedFloorReadback | null, RetainedFloorReadback | null];
}): Decision {
  const { prior, approved, approval, readbacks } = input;
  const [first, second] = readbacks;
  if (
    !prior || !approved || !first || !second ||
    prior.provenance !== "independent-declaration-readback" ||
    approved.provenance !== "independent-declaration-readback" ||
    !approval.subjectAlias.trim() ||
    [prior, approved, first, second].some((evidence) => evidence.subjectAlias !== approval.subjectAlias) ||
    !prior.revision || !approval.revision ||
    prior.revision === approval.revision || approved.revision !== approval.revision ||
    !matchedGrant(first, approval.grantId) || !matchedGrant(second, approval.grantId)
  ) {
    return "not-run";
  }
  const observationIds = [prior, approved, first, second].map(({ observationId }) => observationId);
  if (
    observationIds.some((id) => !id || id.trim() !== id) || new Set(observationIds).size !== observationIds.length ||
    [prior.ordinal, approved.ordinal, approval.ordinal, first.ordinal, second.ordinal].some(
      (ordinal) => !Number.isSafeInteger(ordinal) || ordinal < 0,
    ) ||
    !(prior.ordinal < approved.ordinal && approved.ordinal < approval.ordinal &&
      first.ordinal > approval.ordinal && second.ordinal > approval.ordinal) ||
    first.ordinal === second.ordinal
  ) {
    return "not-run";
  }
  const earlier = new Map(prior.floors.map((floor) => [floor.stream, floor.requiredFields]));
  const [left, right] = approved.floors;
  const previousLeft = earlier.get(left.stream);
  const previousRight = earlier.get(right.stream);
  if (
    left.stream === right.stream || !left.stream || !right.stream ||
    !previousLeft || !previousRight ||
    [previousLeft, previousRight, left.requiredFields, right.requiredFields].some(
      (fields) => new Set(fields).size !== fields.length || fields.some((field) => !field),
    ) ||
    !distinctFields(left.requiredFields, right.requiredFields) ||
    (!distinctFields(previousLeft, left.requiredFields) && !distinctFields(previousRight, right.requiredFields))
  ) {
    return "not-run";
  }
  const firstDecision = judgeRetainedFloor(first, { ...approval, ...left });
  const secondDecision = judgeRetainedFloor(second, { ...approval, ...right });
  return firstDecision === "pass" && secondDecision === "pass" ? "pass" : "fail";
}

function sameCommitments(left: RecipientCommitments, right: RecipientCommitments): boolean {
  return left.purposeCode === right.purposeCode &&
    left.purposeDescription === right.purposeDescription && isDeepStrictEqual(left.retention, right.retention);
}

export function judgeRetainedRecipientTerms(
  receipt: ConsentBindingReceipt | null | undefined,
  expected: ExpectedTerms | null | undefined,
  approval: { readonly grantId: string; readonly revision: string; readonly requestTerms?: RecipientCommitments }
): Decision {
  if (
    !approval.revision ||
    !matchedGrant(receipt, approval.grantId) ||
    expected?.provenance !== "independent-authorized-input" ||
    expected.grantId !== approval.grantId ||
    expected.revision !== approval.revision ||
    receipt.subjectAlias !== expected.subjectAlias ||
    !expected.terms?.id ||
    !expected.terms.version ||
    !["request", "recipient-standing"].includes(expected.terms.source) ||
    // Two agreeing readbacks are not enough if the claimed request terms were not the terms actually sent.
    (expected.terms.source === "request" && (!approval.requestTerms || !sameCommitments(expected.terms, approval.requestTerms))) ||
    (expected.terms.source === "recipient-standing" && expected.standingAuthorized !== true)
  ) {
    return "not-run";
  }
  const { id, version, source } = expected.terms;
  const retained = receipt.terms;
  return retained && receipt.revision === approval.revision &&
    retained.id === id && retained.version === version && retained.source === source &&
    sameCommitments(retained, expected.terms) ? "pass" : "fail";
}
