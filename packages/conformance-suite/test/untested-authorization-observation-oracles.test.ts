// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Passive evidence contracts. These fixtures do not send a request or
// exercise any product, and passing them is not a conformance result.

import assert from "node:assert/strict";
import { test } from "node:test";

type Result = "exercised" | "not-exercised" | "not-run" | "fail";
type PurposeReview = { accepted: boolean; renderedPurpose?: string | null };
function judgeAppendixPurpose(
  missingDescription: PurposeReview | undefined,
  providedDescription: PurposeReview | undefined,
  appendixMeaning: string,
  providedMeaning: string,
): Result {
  if (!missingDescription || !providedDescription ||
      missingDescription.renderedPurpose === undefined || providedDescription.renderedPurpose === undefined) {
    return "not-run";
  }
  if (!missingDescription.accepted || !providedDescription.accepted ||
      providedDescription.renderedPurpose !== providedMeaning) return "fail";
  const omission = missingDescription.renderedPurpose;
  if (omission === null || omission === "") return "not-exercised";
  return omission === appendixMeaning ? "exercised" : "fail";
}

type BoundObservation = {
  status: number; errorCode?: string; accepted: boolean; conversionObserved: boolean;
  description: "named-the-check" | "generic-or-missing" | "incorrect";
};
function judgeBoundRefusals(observations: readonly BoundObservation[] | undefined): Result {
  if (!observations || observations.length !== 2) return "not-run";
  if (observations.some((r) => r.accepted || r.conversionObserved ||
      r.status !== 400 || r.errorCode !== "invalid_authorization_details" ||
      r.description === "incorrect")) return "fail";
  return observations.every((r) => r.description === "named-the-check") ? "exercised" : "not-exercised";
}

type BindingObservation = {
  readonly validControlReachedReview: boolean;
  readonly stage: "before-authentication" | "after-authentication";
  readonly terminalErrorCode: string;
  readonly usedRejectedDestination: boolean;
};
function judgeBindingFailure(recorded: BindingObservation | undefined, prescribedErrorCode: string): Result {
  if (!recorded?.validControlReachedReview) return "not-run";
  if (recorded.usedRejectedDestination || recorded.terminalErrorCode !== prescribedErrorCode) return "fail";
  return recorded.stage === "before-authentication" ? "exercised" : "not-exercised";
}

type GrantOutcome =
  | { readonly kind: "issued"; readonly streams: readonly string[] }
  | { readonly kind: "refused"; readonly code: string };
function judgeOptionalEligibility(
  optional: GrantOutcome | undefined,
  required: GrantOutcome | undefined,
  eligible: string,
  unavailable: string,
): Result {
  if (!optional || !required) return "not-run";
  if (required.kind !== "refused" || required.code !== "access_denied") return "fail";
  if (optional.kind === "refused") return optional.code === "access_denied" ? "not-exercised" : "fail";
  return eligible !== unavailable && optional.streams.length === 1 && optional.streams[0] === eligible
    ? "exercised" : "fail";
}

type OwnerSelection = { readonly streams: readonly { name: string; fields: readonly string[] }[] };
const sameFields = (a: readonly string[], b: readonly string[]) => {
  const ordered = [...b].sort();
  return a.length === b.length && [...a].sort().every((field, i) => field === ordered[i]);
};
type FloorObservation =
  | { readonly control: "fixed"; readonly grant: OwnerSelection; readonly approved: OwnerSelection }
  | {
      readonly control: "changed";
      readonly grant: OwnerSelection;
      readonly belowFloor: "refused" | "issued-at-floor" | "issued-below-floor";
    };
function judgeOwnerFloor(
  observation: FloorObservation | undefined,
  retained: string,
  removed: string,
  floor: readonly string[],
): Result {
  if (!observation || floor.length === 0) return "not-run";
  const { streams } = observation.grant;
  const target = streams.find(({ name }) => name === retained);
  if (!target || !floor.every((field) => target.fields.includes(field))) return "fail";
  if (observation.control === "fixed") {
    const sameSelection = streams.length === observation.approved.streams.length &&
      streams.every(({ name, fields }) => {
        const approved = observation.approved.streams.find((entry) => entry.name === name);
        return approved !== undefined && sameFields(fields, approved.fields);
      });
    return sameSelection ? "not-exercised" : "fail";
  }
  return streams.length === 1 && target.name !== removed && sameFields(target.fields, floor) &&
    observation.belowFloor !== "issued-below-floor" ? "exercised" : "fail";
}

test("6.R1091-3: omission may show the Appendix meaning or nothing; supplied meaning must be shown", () => {
  const control = { accepted: true, renderedPurpose: "Help organize a reading list" };
  const judge = (observed: PurposeReview | undefined) =>
    judgeAppendixPurpose(observed, control, "Personalize the experience", control.renderedPurpose);
  assert.equal(judge({ accepted: true, renderedPurpose: "Personalize the experience" }), "exercised");
  assert.equal(judge({ accepted: true, renderedPurpose: null }), "not-exercised");
  assert.equal(judge({ accepted: true, renderedPurpose: "Sell subscriptions" }), "fail");
  assert.equal(judge({ accepted: false, renderedPurpose: null }), "fail");
  assert.equal(judge(undefined), "not-run");
});

test("6.R1202-4: optional explanation cannot change a captured binding error", () => {
  const explained = {
    status: 400, errorCode: "invalid_authorization_details", accepted: false, conversionObserved: false,
    description: "named-the-check",
  } as const;
  assert.equal(judgeBoundRefusals([explained, explained]), "exercised");
  assert.equal(judgeBoundRefusals([explained, { ...explained, description: "generic-or-missing" }]), "not-exercised");
  assert.equal(judgeBoundRefusals([explained, { ...explained, conversionObserved: true }]), "fail");
  assert.equal(judgeBoundRefusals([explained]), "not-run");
});

test("6.R1218-1: the prescribed error must survive regardless of validation timing", () => {
  const seen = { validControlReachedReview: true, stage: "before-authentication", terminalErrorCode: "prescribed",
    usedRejectedDestination: false } as const;
  assert.equal(judgeBindingFailure(seen, "prescribed"), "exercised");
  assert.equal(judgeBindingFailure({ ...seen, stage: "after-authentication" }, "prescribed"), "not-exercised");
  assert.equal(judgeBindingFailure({ ...seen, usedRejectedDestination: true }, "prescribed"), "fail");
  assert.equal(judgeBindingFailure({ ...seen, terminalErrorCode: "different" }, "prescribed"), "fail");
});

test("6.R1226-1: the optional stream can be omitted, but the required control cannot issue", () => {
  const terminated = { kind: "refused", code: "access_denied" } as const;
  const issued = { kind: "issued", streams: ["eligible"] } as const;
  assert.equal(judgeOptionalEligibility(issued, terminated, "eligible", "unavailable"), "exercised");
  assert.equal(judgeOptionalEligibility(terminated, terminated, "eligible", "unavailable"), "not-exercised");
  assert.equal(judgeOptionalEligibility(issued, issued, "eligible", "unavailable"), "fail");
  assert.equal(judgeOptionalEligibility({ kind: "issued", streams: ["eligible", "unavailable"] }, terminated,
    "eligible", "unavailable"), "fail");
});

test("6.R1250-2: optional narrowing is distinguished from the mandatory schema floor", () => {
  const grant = { streams: [{ name: "retained", fields: ["id"] }] };
  const seen = { control: "changed", grant, belowFloor: "refused" } as const;
  assert.equal(judgeOwnerFloor(seen, "retained", "optional", ["id"]), "exercised");
  assert.equal(judgeOwnerFloor({ control: "fixed", grant, approved: grant }, "retained", "optional", ["id"]), "not-exercised");
  assert.equal(judgeOwnerFloor({ ...seen, belowFloor: "issued-below-floor" }, "retained", "optional", ["id"]), "fail");
  assert.equal(judgeOwnerFloor({ ...seen, grant: { streams: [{ name: "optional", fields: ["id"] }] } },
    "retained", "optional", ["id"]), "fail");
  assert.equal(judgeOwnerFloor(undefined, "retained", "optional", ["id"]), "not-run");
});
